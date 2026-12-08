# Hardware Firmware Guide: `complete_working_hardware_wifirtos_firebase_V2.1.ino`

This guide explains how the ESP32 firmware works: which parts are connected, where data goes, and which lines of code do each job. It ends with a list of bugs found in V2.1.

> **Line numbers** refer to `complete_working_hardware_wifirtos_firebase_V2.1.ino` (1435 lines) exactly as it is now. If you edit the file, the numbers will move.

---

## 1. The big picture

The firmware does two jobs at the same time, on the two cores of the ESP32:

| Core | What runs there | Code |
|---|---|---|
| **Core 0** | **Network task** (`wifiManagerTask`): Wi-Fi, internet check, Firebase reads, writes and live stream | L187–573 |
| **Core 1** | **Arduino `loop()`**: buttons, temperature sensor, OLED, gas and electric heating control | L1147–1283 |

The two sides **never touch each other's variables**. They talk only through two FreeRTOS queues (L56–62, created at L1122–1123):

- **`outgoingQueue`** (20 slots): `loop()` → network task → **Firebase** (things the hardware wants to report)
- **`incomingQueue`** (10 slots): **Firebase** → network task → `loop()` (commands from the mobile app)

Every message is a `NetworkMessage { type, value }` (L56–59). The `type` is one of the `MSG_*` numbers at L26–33.

```mermaid
flowchart LR
    APP["📱 Mobile App"] <-->|"read / write"| FB[("☁️ Firebase Realtime DB<br/>/DEVICES/GEYSER001")]

    subgraph ESP32
      direction LR
      subgraph CORE0["Core 0: wifiManagerTask L187-573"]
        NET["Wi-Fi + internet check<br/>L379-475"]
        WR["Firebase writer<br/>L232-329"]
        SR["Stream callback<br/>L591-734"]
        INIT["Initial settings read<br/>L485-548"]
      end
      subgraph CORE1["Core 1: loop() L1147-1283"]
        CMD["Apply app commands<br/>L1149-1222"]
        CTRL["Heating control<br/>gasMode / electricMode / hybridMode<br/>L1331-1421"]
        REP["Report status<br/>L862-974"]
        BTN["Buttons<br/>L977-1012, L1285-1328"]
      end
      OQ[["outgoingQueue (20)"]]
      IQ[["incomingQueue (10)"]]
    end

    FB -->|"live stream"| SR
    FB -->|"one-time read"| INIT
    SR --> IQ
    INIT --> IQ
    IQ --> CMD
    CMD --> CTRL
    BTN --> OQ
    REP --> OQ
    OQ --> WR
    WR -->|"setInt / setString / setBool"| FB
```

---

## 2. Hardware connections

```mermaid
flowchart LR
    subgraph IN["Inputs"]
      NTC["NTC thermistor 10k, B=3950<br/>+ 10k fixed resistor<br/>GPIO 32 (ADC1)"]
      VF["Valve / flame feedback<br/>from ignition kit<br/>GPIO 5 (INPUT_PULLDOWN)"]
      BT["Temp button<br/>GPIO 25 (INPUT_PULLUP)"]
      BM["Mode button<br/>GPIO 26 (INPUT_PULLUP)"]
      BS["Wi-Fi setup button<br/>GPIO 14 (INPUT_PULLUP)<br/>hold 3 s"]
    end
    subgraph OUT["Outputs"]
      IGN["Ignition kit / gas valve<br/>GPIO 18 (HIGH = gas ON)"]
      HE["Electric heating element relay<br/>GPIO 17 (HIGH = heater ON)"]
      OLED["SSD1306 OLED 128x64<br/>I2C 0x3C<br/>SDA 21, SCL 22"]
    end
    MCU(("ESP32"))
    NTC --> MCU
    VF --> MCU
    BT --> MCU
    BM --> MCU
    BS --> MCU
    MCU --> IGN
    MCU --> HE
    MCU --> OLED
```

| Part | GPIO | Pin mode | Defined at | Set up at |
|---|---|---|---|---|
| NTC thermistor | 32 | analog input, 12-bit, 11 dB | L37 | L1047–1049 |
| Valve / flame feedback | 5 | `INPUT_PULLDOWN` | L38 | L1084 |
| Ignition kit (controls the gas valve) | 18 | `OUTPUT` | L39 | L1085, L1088 |
| Heating element relay | 17 | `OUTPUT` | L40 | L1086, L1089 |
| Temp button | 25 | `INPUT_PULLUP` (press = LOW) | L806 | L1081 |
| Mode button | 26 | `INPUT_PULLUP` (press = LOW) | L807 | L1082 |
| Wi-Fi setup button | 14 | `INPUT_PULLUP` (press = LOW) | L85 | L1094 |
| OLED | SDA 21 / SCL 22 | I2C, address 0x3C | L43–48 | L1052–1059 |

**Wiring the code assumes:**
- **NTC divider:** the formula at L774–775 (`R = 10k × V / (3.3 − V)`) only works if the **10k fixed resistor goes from 3.3 V to GPIO 32 and the NTC goes from GPIO 32 to GND**. If they are swapped, the reading is backwards: the code sees the water get colder as it heats, and the heater never stops.
- GPIO 32 is on ADC1, which is correct: ADC2 pins cannot be read while Wi-Fi is on.
- GPIO 5 is an ESP32 boot-strapping pin. It is usually fine as an input, but make sure the ignition kit does not hold it at an unusual level during power-up.

---

## 3. Firebase data map

Everything is stored under **`/DEVICES/GEYSER001`**. The paths are built at L1097–1105.

| Field | Who writes it | Type | Values | ESP32 code that writes or reads it |
|---|---|---|---|---|
| `isOn` | App **and** ESP32 (mode button) | bool | true / false | read: L532, L609–621, L694–704 · write: L257–261, L278–282 |
| `mode` | App **and** ESP32 (mode button) | string | `"gas"`, `"electric"`, `"hybrid"` | read: L494–508, L675–691, L708–730 · write: L270–274 |
| `target_Temp` | App **and** ESP32 (temp button) | number | 30–100 | read: L514–526, L624–646, L658–672 · write: L243–247 |
| `current_Temp` | ESP32 only | **string** | e.g. `"47.3"` | write: L289–297 |
| `Geyser_state` | ESP32 only | bool | true = actually heating right now | write: L299–308 |
| `Heat_source` | ESP32 only | int | 0 = gas, 1 = electric | write: L310–319 |

Inside the firmware, modes are numbers: **0 = Gas, 1 = Electric, 2 = Hybrid, 3 = Off** (`modeState`, L849; `mode` string, L845).

> **Important:** the app changes settings with a multi-field `update()`. Firebase delivers that to the ESP32 stream as **one JSON event at path `/`**, not as separate `/isOn` or `/mode` events. So **most app commands arrive through the JSON branch at L648–706**. The single-field branches (L609, L624, L708) mostly receive the echo of the ESP32's own writes.

---

## 4. Flow: app → ESP32 (incoming commands)

```mermaid
sequenceDiagram
    participant App as 📱 App
    participant FB as ☁️ Firebase
    participant CB as Stream callback<br/>(core 0) L591-734
    participant IQ as incomingQueue
    participant LP as loop() (core 1)<br/>L1149-1222
    participant HW as Heating control<br/>L1255-1274

    App->>FB: update({isOn / mode / target_Temp})
    FB-->>CB: stream event (JSON at "/")
    CB->>CB: parse JSON L648-706<br/>(or single field L609-646, L708-730)
    CB->>IQ: sendRemoteCommandToQueue() L574-588<br/>MSG_REMOTE_SET_TEMP / MODE / POWER
    LP->>IQ: xQueueReceive() L1151-1152
    LP->>LP: target temp → setTemperature L1154-1168<br/>mode → modeState / mode L1170-1190<br/>power → "Off" or restore mode L1192-1221
    LP->>HW: mode string picks gasMode / electricMode / hybridMode / resetModes
```

How the three command types are applied in `loop()`:

| Message | Lines | What happens |
|---|---|---|
| `MSG_REMOTE_SET_TEMP` (5) | L1154–1168 | If 30–100: `setTemperature = value`. If 40/50/60, also syncs `tempState` so the temp button continues from the right step. |
| `MSG_REMOTE_MODE` (4) | L1170–1190 | Saves it in `lastActiveModeState`. Changes the running `mode` **only if power is ON**. |
| `MSG_REMOTE_POWER` (6) | L1192–1221 | OFF: remembers the mode, sets `mode = "Off"`. ON: restores `lastActiveModeState`. |

**When Firebase first connects** (L485–548), the task reads `mode`, then `target_Temp`, then `isOn` **once** and pushes them into the same queue, so the hardware matches the app after a reboot or reconnect.

---

## 5. Flow: ESP32 → Firebase (outgoing reports)

```mermaid
flowchart TD
    subgraph LOOP["loop() on core 1"]
      A["Every 1 s: readNTCTemperature() L1226-1228"] --> B{"10 s since last send?<br/>L1232"}
      B -->|yes| C["sendWaterTemperatureToQueue() L862-874<br/>MSG_WATER_TEMP"]
      D["Every loop: updateGeyserStateToQueue() L876-911<br/>MSG_GEYSER_STATE (only on change)"]
      E["Every loop: updateHeatSourceToQueue() L913-974<br/>MSG_HEAT_SOURCE (only on change)"]
      F["Temp button → handleTempButton() L1285-1300<br/>MSG_SET_TEMP"]
      G["Mode button → handleModeButton() L1302-1328<br/>MSG_MODE"]
    end
    C --> Q[["outgoingQueue (20 slots)"]]
    D --> Q
    E --> Q
    F --> Q
    G --> Q
    Q --> H["Network task takes 1 message L226-230"]
    H --> I{"internet OK + Wi-Fi up<br/>+ Firebase.ready()? L233-236"}
    I -->|no| H2["keep it pending, try again in 100 ms"]
    I -->|yes| J{"message type"}
    J -->|MSG_SET_TEMP| K1["setInt target_Temp L241-248"]
    J -->|"MSG_MODE 0-2"| K2["setString mode, then setBool isOn=true L263-284"]
    J -->|"MSG_MODE 3 (Off)"| K3["setBool isOn=false L255-262"]
    J -->|MSG_WATER_TEMP| K4["setString current_Temp L288-297"]
    J -->|MSG_GEYSER_STATE| K5["setBool Geyser_state L299-308"]
    J -->|MSG_HEAT_SOURCE| K6["setInt Heat_source L310-319"]
    K1 & K2 & K3 & K4 & K5 & K6 --> R{"success? L321"}
    R -->|yes| S["drop message, take next"]
    R -->|no| H2
```

Only **one message is sent at a time**. If a write fails, the same message is retried every 100 ms until it succeeds (L321–328).

---

## 6. Network task (core 0) in detail

```mermaid
flowchart TD
    START(["wifiManagerTask starts L187"]) --> P["Load Wi-Fi SSID/password from flash L190-192<br/>first boot: copy from secrets.h L195-200"]
    P --> LOOP{{"while(true) L224"}}
    LOOP --> W1["Send 1 pending Firebase write L225-329"]
    W1 --> W2["Print free heap every 5 s L330-341"]
    W2 --> W3{"GPIO14 held 3 s? L350-362"}
    W3 -->|yes| PORTAL["startSetupPortal() L137-166<br/>AP 'ESP32-WiFi-Setup' / 'esp32setup'<br/>BLOCKS up to 180 s"]
    W3 -->|no| W4
    PORTAL --> W4{"Wi-Fi connected? L379"}
    W4 -->|no| RC["Stop stream, reset flags L384-396<br/>Reconnect with backoff 5 s → 30 s L399-418"]
    RC --> DLY
    W4 -->|yes| FI{"Firebase initialized? L432"}
    FI -->|no| FBI["Firebase.begin() with legacy token L433-447"]
    FI -->|yes| IC
    FBI --> IC{"15 s since last internet check? L449"}
    IC -->|yes| HIA["hasInternetAccess() L168-185<br/>GET connectivitycheck.gstatic.com → expect 204"]
    IC -->|no| ST
    HIA --> ST{"internet + ready + stream not started? L477-481"}
    ST -->|yes| RD["Read mode, target_Temp, isOn once L485-548"]
    RD --> BS["setStreamCallback + beginStream(/DEVICES/GEYSER001) L550-565"]
    ST -->|no| DLY
    BS --> DLY["vTaskDelay 100 ms L569"]
    DLY --> LOOP
```

---

## 7. Main loop (core 1) in detail

```mermaid
flowchart TD
    L(["loop() L1147"]) --> A["Take 1 app command from incomingQueue<br/>and apply it L1149-1222"]
    A --> B{"1 s passed? L1226"}
    B -->|yes| C["Read NTC (16 samples) L1227-1228<br/>queue temp every 10 s L1230-1235<br/>redraw OLED L1237"]
    B -->|no| D
    C --> D["readButtons() L1242 → debounced 50 ms L977-1012"]
    D --> E{"Temp button pressed? L1244"}
    E -->|yes| E1["handleTempButton(): 40 → 50 → 60 → 40 L1285-1300"]
    D --> F{"Mode button pressed? L1249"}
    F -->|yes| F1["handleModeButton(): Gas → Electric → Hybrid → Off L1302-1328"]
    E1 --> M
    F1 --> M
    E -->|no| M
    F -->|no| M
    M{"mode? L1255-1274"}
    M -->|Gas| G["gasMode() L1331-1395"]
    M -->|Electric| EL["electricMode() L1399-1406"]
    M -->|Hybrid| HY["hybridMode() L1408-1421"]
    M -->|Off| OFF["resetModes() once L1267-1274"]
    G & EL & HY & OFF --> R["updateGeyserStateToQueue() L1276<br/>updateHeatSourceToQueue() L1278"]
    R --> L
```

### 7.1 Gas mode: ignition logic (`gasMode`, L1331–1395)

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Igniting: ignition condition true L1336-1339<br/>IGNITION_PIN HIGH L1342
    Igniting --> NoGas: after 9 s, feedback LOW L1353-1362<br/>IGNITION_PIN LOW, retry in 60 s
    Igniting --> Burning: after 9 s, feedback HIGH L1364-1370<br/>gasAvailable = true
    Burning --> FlameLost: feedback goes LOW L1373-1381
    FlameLost --> Idle: retry after 60 s
    Burning --> TempReached: waterTemp >= setTemperature L1387-1393<br/>IGNITION_PIN LOW
    TempReached --> Igniting: water cools down (see bug B10)
    NoGas --> Igniting: 60 s later (forever, see bug B9)
```

- **Ignition condition (L1336–1339):** the sensor is valid, no ignition is in progress, and either
  (a) gas is not available, the retry timer has expired and the water is below the set temperature, or
  (b) the target was reached earlier (`electricHeating` flag), the water has dropped 2 °C, and the valve is closed.
- **Ignition check (L1350–1371):** waits 9 s. Feedback LOW means no gas, so it shuts off. Otherwise gas is available.
- **Flame-loss monitor (L1373–1384):** while burning, feedback LOW means the flame went out, so it shuts off and retries after 60 s.
- **Thermostat (L1387–1393):** at the set temperature the valve closes.

### 7.2 Electric mode (`electricMode`, L1399–1406)

Simple thermostat: heater **ON** below `setTemperature − 2`, heater **OFF** at or above `setTemperature`.

### 7.3 Hybrid mode (`hybridMode`, L1408–1421)

Runs `gasMode()` first (**gas has priority**). Then, if gas is not burning and not igniting, the electric heater works as a thermostat. While gas is burning or igniting, the heater is forced OFF.

### 7.4 Off (`resetModes`, L1423–1434)

Sets both outputs LOW and clears `gasAvailable`, `ignitionInProgress` and `retryCount`.

### 7.5 What gets reported

| Report | Lines | Rule |
|---|---|---|
| `Geyser_state` | L876–911 | true if gas is burning (`gasAvailable && valve && !ignitionInProgress`) **or** GPIO 17 is HIGH. Sent only when it changes. |
| `Heat_source` | L913–974 | Gas mode → 0. Electric mode → 1. Hybrid → whichever is actually heating. Off → nothing sent. Sent only when it changes. |
| `current_Temp` | L1230–1235 | Every 10 s, only if the sensor reading is valid. |

---

## 8. Line-by-line map of the file

| Lines | What is there |
|---|---|
| 1–7 | Header comments: ignition-kit design, no flame sensor, Wi-Fi/Firebase run in a FreeRTOS task |
| 10–23 | Library includes. `secrets.h` (L23) holds `WIFI_SSID`, `WIFI_PASSWORD`, `FIREBASE_HOST` and `FIREBASE_AUTH` |
| 25–33 | Message type numbers (`MSG_MODE` … `MSG_HEAT_SOURCE`) used in the queues |
| 35–40 | Pin definitions: NTC 32, valve feedback 5, ignition 18, heater 17 |
| 42–48 | OLED size, I2C address, `display` object |
| 50–51 | `val`: unused |
| 54–62 | `NetworkMessage` struct and the two queue handles |
| 65 | Start of the network-code `namespace` (ends L747) |
| 66–69 | Forward declarations for the queue helper and stream callbacks |
| 71–83 | Network constants: internet check URL, setup AP name and password, timings, backoff |
| 85–87 | Wi-Fi setup button on GPIO 14 |
| 89–93 | WiFiManager, Preferences (flash storage), saved SSID and password |
| 94–109 | Firebase objects, fixed device ID `GEYSER001`, path strings |
| 111–113 | `timeReached()`: millis() comparison that survives overflow |
| 115–136 | `openWiFiConfigurationPortal()`: **unused** |
| 137–166 | `startSetupPortal()`: opens the Wi-Fi setup hotspot and saves new credentials to flash |
| 168–185 | `hasInternetAccess()`: HTTP GET to Google, expects 204 |
| 187–573 | **`wifiManagerTask()`**, the whole network side (see section 6) |
| 190–200 | ↳ load Wi-Fi credentials from flash, or import them from `secrets.h` the first time |
| 204–220 | ↳ local state flags and timers |
| 225–329 | ↳ take one message from `outgoingQueue` and write it to Firebase |
| 330–341 | ↳ heap usage print every 5 s |
| 346–362 | ↳ 3-second hold on GPIO 14 opens the setup portal |
| 366–377 | ↳ `credentialsChanged` reconnect: **never runs** (nothing sets it to true) |
| 379–422 | ↳ Wi-Fi lost: stop stream, reconnect with backoff |
| 424–431 | ↳ first moment Wi-Fi connects |
| 432–447 | ↳ `Firebase.begin()` setup |
| 449–475 | ↳ internet check every 15 s |
| 477–566 | ↳ start the stream: initial read (485–548), callback (550–554), `beginStream` (556–565) |
| 574–588 | `sendRemoteCommandToQueue()`: puts an app command into `incomingQueue` |
| 590–734 | `firebaseStreamCallback()`: decides what changed in Firebase |
| 609–621 | ↳ `/isOn` changed |
| 624–646 | ↳ `/target_Temp` changed |
| 648–706 | ↳ JSON event (app `update()` and the first snapshot): reads `target_Temp`, `mode`, `isOn` |
| 708–730 | ↳ `/mode` changed |
| 737–744 | Stream timeout callback (only prints) |
| 750–797 | NTC thermistor constants and `readNTCTemperature()` (16-sample average, Beta formula, range checks) |
| 800–808 | Button struct: temp button GPIO 25, mode button GPIO 26 |
| 810–816 | Timing `#define`s (mostly unused, see B22) |
| 818–850 | Global state: gas flags, set temperature (default 40), mode (default **Hybrid**, ON) |
| 852–860 | Function prototypes |
| 862–874 | `sendWaterTemperatureToQueue()` |
| 876–911 | `updateGeyserStateToQueue()` |
| 913–974 | `updateHeatSourceToQueue()` |
| 977–1012 | `readButtons()`: 50 ms debounce, ignored during ignition |
| 1013–1042 | `updateOLED()`: water temp, set temp, mode |
| 1044–1145 | **`setup()`** |
| 1045–1049 | ↳ Serial at 9600, ADC setup |
| 1051–1074 | ↳ OLED init and 5-second splash screen |
| 1076–1092 | ↳ pin modes, outputs LOW, first temperature reading |
| 1094 | ↳ GPIO 14 setup button |
| 1096–1114 | ↳ build and print the Firebase paths |
| 1116–1119 | ↳ Wi-Fi station mode, hostname |
| 1121–1130 | ↳ create the two queues |
| 1131–1144 | ↳ start `wifiManagerTask` on core 0 (8 KB stack, priority 1) |
| 1147–1283 | **`loop()`** (see section 7) |
| 1149–1222 | ↳ apply one app command |
| 1224–1240 | ↳ every 1 s: read sensor, send temperature every 10 s, redraw OLED |
| 1242–1253 | ↳ handle button presses |
| 1255–1274 | ↳ run the selected mode |
| 1276–1278 | ↳ report heating state and source |
| 1285–1300 | `handleTempButton()`: 40 → 50 → 60 → 40, send to Firebase |
| 1302–1328 | `handleModeButton()`: Gas → Electric → Hybrid → Off, send to Firebase |
| 1331–1395 | `gasMode()`: ignition, gas check, flame-loss, thermostat |
| 1399–1406 | `electricMode()`: heater thermostat |
| 1408–1421 | `hybridMode()`: gas first, electric as backup |
| 1423–1434 | `resetModes()`: all outputs off |

---

## 9. Bugs found

Severity: 🔴 **Critical** (safety: heating or gas can stay on when it should not) · 🟠 **High** · 🟡 **Medium** · ⚪ **Low**

### 🔴 B1. Turning the geyser OFF works only the first time
**Where:** L1268 (with L820, L1256, L1260, L1264)
A new `static bool offModeResetDone` is declared inside the `"Off"` branch. It **hides** the global variable of the same name at L820. The Gas, Electric and Hybrid branches reset the *global* one, never this local one. After the first OFF it stays `true` forever, so `resetModes()` **never runs again**.
**Result:** on the 2nd and later OFF (from the app or the button), GPIO 17 (heater) and GPIO 18 (gas) **stay in their last state**. The geyser can keep heating while the app and the OLED show "Off".
**Fix:** delete L1268 so the global flag is used.

### 🔴 B2. Changing mode leaves the other heat source running
**Where:** L1255–1266, `electricMode()` L1399–1406, `gasMode()` L1331–1395
Each mode function only controls its own output. `electricMode()` never touches GPIO 18, and `gasMode()` never touches GPIO 17.
- **Electric → Gas:** if the heater was ON, GPIO 17 stays HIGH **forever**. Nothing in Gas mode turns it off, and there is no thermostat for it.
- **Gas or Hybrid → Electric:** if gas was burning, GPIO 18 stays HIGH, and the gas thermostat (L1387) no longer runs. **Gas burns with no temperature limit.**
- **Hybrid → Gas:** same problem as Electric → Gas for the heater.

**Fix:** when the mode changes, call `resetModes()` first. Also, at the start of `gasMode()` force GPIO 17 LOW, and at the start of `electricMode()` force GPIO 18 LOW and clear the gas flags.

### 🔴 B3. Sensor failure leaves heating ON
**Where:** L1227–1228, L1401–1405, L1412–1417, L1387
When the NTC is disconnected or shorted, `readNTCTemperature()` returns `NAN` and `waterTemp = NAN`. Every comparison with `NAN` is false, so:
- `electricMode()`: neither the ON nor the OFF branch runs, so **the heater stays in its last state** (possibly ON forever).
- `gasMode()`: the close-valve check needs `waterTempValid` (L1387), so **burning gas is never shut off**.

The OLED shows "Sensor Err", but nothing is switched off.
**Fix:** at the top of the mode section in `loop()`, if `!waterTempValid`, call `resetModes()` and skip the heating logic.

### 🔴 B4. Up to 100 °C is accepted, and there is no separate over-temperature cutoff
**Where:** L518, L632, L662, L1157 (the app slider also allows up to 100)
Water near 100 °C means boiling and pressure in the tank. The only stop is the thermostat, so if B1, B2 or B3 happens, nothing else protects the geyser.
**Fix:** cap the target in firmware (for example at 75 °C, agreed with the app team). Add an independent cutoff, such as everything OFF if `waterTemp > 85`, no matter the mode.

### 🟠 B5. After a power cut the geyser starts heating by itself
**Where:** L845–848 (`mode = "Hybrid"`, `remotePowerOn = true`, `setTemperature = 40`)
Settings are not saved in flash (Preferences is only used for Wi-Fi). On every boot the geyser starts **Hybrid, ON, 40 °C** straight away. It changes only when Firebase answers. **With no internet it keeps heating**, even if the user had turned it OFF in the app.
**Fix:** save `mode`, power and `setTemperature` in Preferences whenever they change and load them in `setup()`, or boot in OFF until Firebase is read.

### 🟠 B6. Offline: button presses get lost, and the old app values override them on reconnect
**Where:** L1232–1234 (temperature every 10 s), L1122 (queue of 20), L870, L1296–1298, L1324–1326, L477–548
1. While offline, a water-temperature message is queued every 10 s. After about **3 minutes** the 20-slot queue is full, and later **button presses are dropped** ("queue is full").
2. Even before that, on reconnect the **initial read (L485–548) runs before the queued button messages are written** (writes need `internetAvailable`, which only becomes true later in the same pass). Example: the user turns the geyser OFF with the button while offline. On reconnect the ESP32 reads `isOn = true` from Firebase, **turns ON and starts igniting**, then sends its OFF and turns off again.

**Fix:** do not queue water temperature while offline (only the latest value matters, so keep it in a variable and send when online). Send pending local changes **before** the initial read.

### 🟠 B7. Button changes don't cancel a running schedule, so the app overwrites them later
**Where:** L241–248 and L251–285 (compare the app: `contexts/GeyserContext.tsx` L300–326, `functions/src/scheduleLogic.ts` L362–365)
When the app changes a setting, it also clears `activeScheduleId` and `beforeSchedule`. The firmware's button writes don't. If someone presses a button **during a schedule**, the app restores the old saved settings when that schedule ends, undoing the button press.
**Fix:** when the firmware writes a button change, also set `DEVICES/GEYSER001/activeScheduleId` and `beforeSchedule` to null (for example with `Firebase.deleteNode`).

### 🟠 B8. The stream reads `isOn`, `mode` and `target_Temp` from any JSON at any path (needs testing)
**Where:** L648–706, and the `endsWith()` checks at L609, L624, L708
The JSON branch never checks that the event is for the device root (`/`). The `endsWith()` checks would also match deeper paths like `/beforeSchedule/isOn`. When a schedule starts, the app also writes `beforeSchedule = {isOn, target_Temp, mode}` (the **old** settings). If Firebase delivers that as its own event, the ESP32 applies the **old settings as a command**, for example turning off right when a schedule turns it on.
**Fix:** handle JSON only when `changedPath == "/"`, and compare exact paths (`changedPath == "/isOn"`) instead of `endsWith`.

### 🟠 B9. Endless gas ignition retries when there is no gas
**Where:** L1360–1362 (`retryCount++; if (retryCount >= 2) retryCount = 1;`), L1337
`retryCount` is always pinned to 1, so with no gas the ESP32 retries **every 60 s forever**. Each try holds the ignition / gas output HIGH for 9 s. Unless the ignition kit cuts the gas itself when there is no flame, that releases unburned gas every minute. The comment "Reset retry count" at L1358 does not match the code.
**Fix:** stop after N failed tries (for example 3), stay in a "gas fault" state, show it on the OLED, and report it to Firebase. Confirm with the ignition-kit datasheet whether it has its own flame-failure cutoff.

### 🟡 B10. Gas re-ignites as soon as the water drops 0.1 °C below target (short cycling)
**Where:** L1337 (first part of the ignition condition) compared with L1338
The second part waits for `setTemperature − 2`, but the first part (`!gasAvailable … && waterTemp < setTemperature`) is also true after the thermostat closes the valve (L1391 sets `gasAvailable = false`, and the retry timer has long expired). So the 2 °C gap is ignored. Sensor noise near the target can cause a new 9-second ignition again and again.
**Fix:** use `waterTemp <= setTemperature - 2` in the first part too.

### 🟡 B11. `resetModes()` doesn't reset every flag
**Where:** L1423–1434
`valve`, `electricHeating` and `lastRetryTime` are left as they were. A stale `valve = true` blocks the second ignition path (L1338 needs `!valve`) the next time Gas or Hybrid mode starts.
**Fix:** also set `valve = false; electricHeating = false; lastRetryTime = 0;`.

### 🟡 B12. Output pins float for 5 seconds at boot
**Where:** L1074 (5 s splash `delay`) happens before L1085–1089 (`pinMode OUTPUT`). L1076–1077 call `digitalWrite` before `pinMode`, which does nothing useful.
During the splash screen GPIO 17 and 18 are still floating inputs. A relay or ignition driver without a pull-down resistor can switch ON at power-up.
**Fix:** make `pinMode(..., OUTPUT)` plus `digitalWrite(..., LOW)` for pins 17 and 18 the **first lines of `setup()`**, and fit pull-down resistors on the driver inputs.

### 🟡 B13. Slow serial printing slows down the control loop
**Where:** L1045 (`Serial.begin(9600)`), L1383 (`"Gas Mode: Flame is stable."` printed on **every** loop pass while gas burns)
At 9600 baud the serial buffer fills, and `Serial.println` then waits, so `loop()` slows down (buttons and safety checks run less often).
**Fix:** use `Serial.begin(115200)` and print only when something changes.

### 🟡 B14. Every board uses the same device ID
**Where:** L100 (`const String deviceID = "GEYSER001";`)
Every geyser flashed with this code reads and writes the **same** Firebase node, so two units would control each other.
**Fix:** make the ID unique per board (for example from `WiFi.macAddress()`) and print it, or put it on a QR label, for the app's claim screen.

### ⚪ B15. Wi-Fi setup portal blocks the network task for up to 3 minutes
**Where:** L356 → `startSetupPortal()` L137–166 (timeout 180 s, L140)
While the portal is open, nothing is sent to Firebase and the outgoing queue fills up (see B6). Heating control on core 1 keeps running, so this is acceptable, but the team should know about it.

### ⚪ B16. `Firebase.begin()` is called again after every Wi-Fi drop
**Where:** L395 sets `firebaseInitialized = false`, so L433–447 run again
Some versions of the Firebase-ESP32 library leak memory when `begin()` is called repeatedly. Watch the `[MEMORY]` log (L336–340) after many Wi-Fi drops.

### ⚪ B17. A failed stream start is retried every 100 ms
**Where:** L556–565
There is no waiting time between retries, so a server problem floods Firebase and the serial log. Add a backoff like the Wi-Fi one.

### ⚪ B18. Hybrid and Electric use different OFF points
**Where:** L1414 (`waterTemp > setTemperature`) vs L1403 (`>=`)
Make them the same.

### ⚪ B19. Mode button after an app OFF always goes to Gas
**Where:** L1304
An app OFF sets `modeState = 3`. The next mode-button press gives `(3+1) % 4 = 0`, which is Gas, not the last mode the user had. This is a small usability issue.

### ⚪ B20. The internet check depends on one Google URL
**Where:** L72–73, L452, L477
If a network blocks `connectivitycheck.gstatic.com`, Firebase never starts, even if Firebase itself can be reached.

### ⚪ B21. Confusing code structure and wrong comments in the stream callback
**Where:** L647–708, L732–733
The `else if (changedPath.endsWith("/mode"))` at L708 is attached to the JSON `if` at L648, not to the `isOn`/`target_Temp` chain above it. It works only by luck. The comment at L732–733 says the root JSON snapshot is "ignored", but it **is** handled at L648–706.

### ⚪ B22. Dead or unused code (safe to remove, makes the file easier to read)
- `openWiFiConfigurationPortal()` L115–136 and the global `wifiManager` L89 (never used; `startSetupPortal` makes its own at L138)
- `credentialsChanged` L93 and the block at L366–377 (nothing ever sets it to true)
- `kSetupApName` and `kSetupApPassword` L74–75 (the same strings are typed again at L124–125 and L145–146)
- `kFailuresBeforeReconnect` L81 (only used in a print, nothing happens after 3 failures)
- `lastButtonReading`, `stableButtonState`, `lastDebounceTime` L218–220; `lastBtnState` L86
- `val` L51; `button_time`, `last_button_time` L810–811; `baselineTemp`, `lastFlameCheckTime`, `lastWaterTempUpdate`, `lastThermoTemp`, `thermocoupleTemp` L821–833; `lastTempPressTime`, `lastModePressTime` L850
- `IGNITION_DELAY` L814, `WATER_TEMP_INTERVAL` L816 (says 2000, but the real interval is a hard-coded 10000 at L1232)
- `DEBOUNCE_DELAY` is defined twice with different values: 50 at L87 and `#define` 1000 at L813. Neither is used, but any future use would silently get 1000.

### ⚪ B23. The Firebase database secret is built into the firmware
**Where:** L435 (`legacy_token = FIREBASE_AUTH` from `secrets.h`)
Anyone who reads the flash can get full admin access to the whole database. This is acceptable for the prototype (the database rules are open anyway), but before release it should move to per-device authentication.

---

## 10. Suggested fix order

1. **B1, B2, B3** (each is a few lines and fixes heating or gas that cannot be turned off)
2. **B4, B12** (temperature cap and safe outputs at boot)
3. **B5, B9** (safe behaviour after a power cut and a gas fault limit)
4. **B6, B7, B8** (keeping the app and the hardware in step)
5. Everything else
