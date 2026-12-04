# Updated Understanding: what changed since the original project

[Understanding.md](Understanding.md) describes the project **as it was received** (commit `4b16790`), including its bugs.
This document describes **everything that has changed since then**, how scheduling works now, and how to move scheduling to the cloud later.

Read both: Understanding.md for the parts that did not change (login, claiming, screens), this file for what is new.

---

## Table of contents

1. [Summary](#1-summary)
2. [How the app works now](#2-how-the-app-works-now)
3. [Scheduling: the two schedulers](#3-scheduling-the-two-schedulers)
4. [The schedule rules](#4-the-schedule-rules)
5. [Database changes](#5-database-changes)
6. [Local scheduler (current)](#6-local-scheduler-current)
7. [Cloud Function (ready, not deployed)](#7-cloud-function-ready-not-deployed)
8. [How to switch to the Cloud Function](#8-how-to-switch-to-the-cloud-function)
9. [Other app changes](#9-other-app-changes)
10. [Original bugs: fixed and still open](#10-original-bugs-fixed-and-still-open)
11. [Every file that changed](#11-every-file-that-changed)
12. [Building and running](#12-building-and-running)
13. [Known issues and next steps](#13-known-issues-and-next-steps)
14. [Home temperature dial](#14-home-temperature-dial)
15. [Usage tracking (gas / electric time)](#15-usage-tracking-gas--electric-time)
16. [Black-box testing and fixes](#16-black-box-testing-and-fixes)
17. [Notifications and the high-temperature alarm](#17-notifications-and-the-high-temperature-alarm)
18. [Energy Usage screen](#18-energy-usage-screen)

---

## 1. Summary

| Area | Before | Now |
| --- | --- | --- |
| Where schedules are saved | Only on one phone (AsyncStorage) | **Firebase** `schedules/{deviceId}`, shared by every phone, with an offline copy on the phone |
| Who runs schedules | Several timers on the phone, needing an exact-minute match | **One** scheduler using one set of tested rules: the **local scheduler** on the phone today, a **Cloud Function** later |
| Schedule fields | Start time + duration, every day | **Start time + end time**, chosen **days of the week**, temperature, **mode** |
| Schedule screen | Old list + separate create screen | New one-page list + bottom sheet editor with a custom clock picker |
| Overlapping schedules | Not handled | Newest wins; when it ends, the geyser **goes back** to the earlier one that is still open |
| After a schedule | Geyser turned off | Geyser goes back to **the settings it had before** (saved in `beforeSchedule`) |
| Manual change during a schedule | Could be overridden | Stops that schedule **for today only** |
| Home status | "Online/Offline" label (really on/off) | **Wi-Fi icon** (phone's internet) + **mode icons** while the hardware reports `Geyser_state = true` |
| Offline phone | Commands queued and sent later | Commands **blocked** with a "No internet connection" popup |
| Logout | Schedule data stayed on the phone | Local data cleared, warning if anything is not synced yet |
| Installable app | Only Expo Go | **APK** built with EAS (cloud build, free) |
| Home dial | Current temperature only, decorative segments | **Target** in the centre, a **progress ring** filling up to the target, a dot and label for the **current** temperature ([§14](#14-home-temperature-dial)) |
| Today's Usage card | Rough estimate saved on one phone | **Real gas and electric heating time**, from the hardware's `Heat_source` field, saved per day in Firebase `usage/` ([§15](#15-usage-tracking-gas--electric-time)) |
| Profile name / password change | Showed "Success" but saved nothing | **Really saved** in Firebase ([§16](#16-black-box-testing-and-fixes)) |
| Notifications | In-app notification list (bell on Home, Settings section) that did nothing useful | Removed. Only **two phone notifications**: "Geyser added successfully" (once) and a **High Temperature Warning** alarm above 100 °C with a full-screen warning, even when the app is closed ([§17](#17-notifications-and-the-high-temperature-alarm)) |
| Permissions | Nothing asked on first install | A **permissions screen** on startup (notifications, full-screen alarm, battery, phone sleep settings) ([§17](#17-notifications-and-the-high-temperature-alarm)) |
| Usage history | None | **Energy Usage** screen: Week / Month / Year charts, gas/electric split, comparison with the previous period ([§18](#18-energy-usage-screen)) |

---

## 2. How the app works now

```mermaid
flowchart LR
    User((User)) -->|taps| App[Mobile app]
    App -->|isOn, target_Temp, mode| DEV[(Firebase<br/>DEVICES/id)]
    App -->|create / edit / delete| SCH[(Firebase<br/>schedules/deviceId)]
    ESP[ESP32 in geyser] -->|current_Temp, Geyser_state, Heat_source| DEV
    DEV -->|live updates| ESP
    DEV -->|live updates| App
    App -->|heating time per day| USE[(Firebase<br/>usage/deviceId)]

    subgraph Scheduler [Schedule runner: ONE of these]
      LS[Local scheduler<br/>on the phone<br/>ACTIVE NOW]
      CF[Cloud Function runSchedules<br/>Google servers<br/>FUTURE]
    end
    SCH --> LS
    SCH --> CF
    LS -->|turn on/off, temp, mode| DEV
    CF -.->|turn on/off, temp, mode| DEV
```

The ESP32 does **not** need to know about schedules. A schedule simply changes `isOn`, `target_Temp` and `mode` in `DEVICES/{id}`, exactly as if the user had tapped the buttons, and the ESP32 reacts as it always did.

---

## 3. Scheduling: the two schedulers

Both schedulers use **the same rules file**: [functions/src/scheduleLogic.ts](functions/src/scheduleLogic.ts). Only "who runs it, and how often" differs.

| | Local scheduler (current) | Cloud Function (future) |
| --- | --- | --- |
| Runs on | The user's phone | Google's servers |
| How often | Every **10 seconds** | Every **1 minute** |
| Phone off / no internet | ❌ Nothing runs | ✅ Still works |
| App closed (our APK) | ✅ Every 10 s (background service + notification) | ✅ Not affected |
| App closed (Expo Go) | ⚠️ About every 15+ min (Android decides) | ✅ Not affected |
| Cost | Free | Needs the Firebase **Blaze** plan (a card is required; normal use stays inside the free quota) |
| Main file | [services/localScheduler.ts](services/localScheduler.ts) | [functions/src/index.ts](functions/src/index.ts) |

**The switch:** [constants/scheduler.ts](constants/scheduler.ts)

```ts
export const SCHEDULER_MODE: 'local' | 'cloud' = 'local';
```

> ⚠️ **Never run both at once.** When you move to the cloud, deploy the function **and** release an app with `'cloud'` together. See [section 8](#8-how-to-switch-to-the-cloud-function).

**Why the local scheduler?** The Cloud Function could not be deployed because the Blaze plan was refused (a virtual card was rejected). The local scheduler was added **for testing**, and it is now the main scheduler. The Cloud Function code is kept so the project can go back to it.

---

## 4. The schedule rules

These are in [scheduleLogic.ts](functions/src/scheduleLogic.ts) (function `planDevice`) and covered by **35 automatic tests** ([scheduleLogic.test.ts](functions/src/scheduleLogic.test.ts)).

1. **Time window.** A schedule is "open" from its start time up to (not including) its end time, on its chosen days, in the `Asia/Karachi` timezone. If the end is earlier than the start (e.g. 23:00 → 01:00) it runs past midnight and belongs to the day it started.
2. **Once per day.** Each schedule starts at most once per occurrence (`lastStartDate`). So if you switch it off by hand halfway, it does **not** switch itself back on.
3. **Start.** When an open schedule has not started yet, the geyser is turned on with its temperature and mode. If several start together, the most recent start wins.
4. **Overlap, go back.** When the running schedule ends (or is disabled or deleted) while another one is still open, the geyser **returns to that other schedule**.
   Example: A 7:00–8:00 at 50 °C, B 7:15–7:45 at 60 °C → 7:00 A, 7:15 B, 7:45 back to A, 8:00 end.
5. **Remember and restore.** Before the first schedule takes control, the geyser's own settings (`isOn`, `target_Temp`, `mode`) are saved in `DEVICES/{id}/beforeSchedule`. When no schedule is open any more, they are **restored**.
6. **Manual change wins.** On/off, temperature or mode changed by hand clears `activeScheduleId` and `beforeSchedule`. The schedule stops controlling the geyser **for today**, and runs again on its next day.

Because the rules ask "is the window open **right now**?" instead of "is it exactly 7:00?", a late check still does the right thing, just late. This fixes the old "missed minute" bug.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running: window opens<br/>save beforeSchedule<br/>isOn=true, temp, mode
    Running --> Running: newer schedule opens<br/>switch to it
    Running --> Running: running one ends,<br/>older one still open<br/>go back to it
    Running --> Idle: no schedule open<br/>restore beforeSchedule
    Running --> Manual: user changes on/off,<br/>temp or mode
    Manual --> Idle: (schedule waits<br/>for its next day)
```

---

## 5. Database changes

### 5.1 New branch: `schedules/`

```text
schedules/
└── {deviceId}/                      e.g. "GEYSER001"
    └── {scheduleId}/                 Firebase push id
        ├── name:          "Schedule 1"
        ├── startTime:     "07:00"            ← 24-hour, local time
        ├── endTime:       "07:30"            ← earlier than startTime = ends next day
        ├── temperature:   50                 ← 30–100
        ├── mode:          "electric"         ← "electric" | "gas" | "hybrid"
        ├── days:          [1, 2, 3, 4, 5]    ← 0 = Sunday … 6 = Saturday
        ├── enabled:       true
        ├── timezone:      "Asia/Karachi"
        ├── lastStartDate: "2026-11-24"       ← written by the scheduler
        ├── createdAt:     1764000000000      ← milliseconds since 1970 (a timestamp)
        └── updatedAt:     1764000000000
```

Schedules are stored **per device**, so every phone logged into that geyser's account sees the same list. Old schedules that only have `durationMinutes` are still understood.

### 5.2 New fields in `DEVICES/{deviceId}`

| Field | Written by | Meaning |
| --- | --- | --- |
| `activeScheduleId` | Scheduler; the app clears it on manual changes | Which schedule is controlling the geyser right now (`null` = none) |
| `beforeSchedule` | Scheduler; the app clears it on manual changes | `{ isOn, target_Temp, mode }` saved before the first schedule took control, restored afterwards |
| `Geyser_state` | **ESP32 (hardware team)** | `true` while the geyser is **really heating**. The Home screen shows the mode icons only while this is `true`. |

| `Heat_source` | **ESP32 (hardware team)** | What is heating the water right now: `0` = **gas**, `1` = **electric**. Used to count usage time ([§15](#15-usage-tracking-gas--electric-time)). |

> **For the hardware team:**
> - Write `DEVICES/{deviceId}/Geyser_state` as a **boolean**, when the heating state changes and once after boot. It is different from `isOn` (the user's command).
> - Write `DEVICES/{deviceId}/Heat_source` as a **number** (`0` gas, `1` electric) whenever the heat source changes, and once after boot. In hybrid mode, write whichever source is actually in use.

### 5.3 Security rules

The database rules are **deliberately left open for now**, until it is known how the ESP32 signs in to Firebase. `firebase.json` has **no `database` section** on purpose, so a deploy can never change the rules by accident. The live rules are backed up in [docs/firebase/database.rules.live-backup.json](docs/firebase/database.rules.live-backup.json).

### 5.4 Keys saved on the phone (AsyncStorage)

| Key | What it holds |
| --- | --- |
| `@schedules_cache:{deviceId}` | Copy of the schedule list, so it shows while offline |
| `@schedules_outbox:{deviceId}` | Schedule changes made offline, sent when the connection is back |
| `@local_scheduler_device` | Device the local scheduler runs for (needed by the background task) |
| `@local_scheduler_last_run` | When the local scheduler last checked |
| `@high_temp_alerted:{deviceId}` | The high-temperature alarm already fired and is waiting for the water to cool below 95 °C ([§17](#17-notifications-and-the-high-temperature-alarm)) |
| `@permissions_setup_done` | The permissions screen was finished or skipped, so it isn't shown again |
The old `@geyser_usage_tracking` key is no longer used: usage now lives in Firebase (`usage/`, see 5.5).

### 5.5 New branch: `usage/`

```text
usage/
└── {deviceId}/
    ├── session/                  ← the heating period running right now (missing = not heating)
    │   ├── source:  1            ← 0 = gas, 1 = electric
    │   ├── since:   1795960421256 ← when it started (ms, Firebase server time)
    │   └── seenAt:  1795960488552 ← last time an app confirmed it was still heating
    └── days/
        └── 2026-11-29/           ← Pakistan date (Asia/Karachi)
            ├── gasSeconds:      172
            └── electricSeconds: 3600
```

Days are **kept forever** (a new day only adds a new entry). `usage/{deviceId}` is deleted only when the device is **unclaimed**.

The old keys (`@geyser_schedules`, `@active_schedule`, `@device_id`, `@schedule_execution_log`, `@last_schedule_check`) are migrated once and then removed. All schedule keys are cleared on logout.

---

## 6. Local scheduler (current)

File: [services/localScheduler.ts](services/localScheduler.ts)

```mermaid
flowchart TD
    Start[Geyser claimed / app opened<br/>GeyserContext] --> SLS[startLocalScheduler deviceId]
    SLS --> Q{Our own APK<br/>on Android?}
    Q -->|yes| FGS[Foreground service<br/>react-native-background-actions<br/>notification: Geyser schedules active]
    Q -->|no: Expo Go| TMR[Timer every 10 s<br/>only while the app is open]
    SLS --> BF[Background fetch task<br/>every 15+ min, also after reboot<br/>FALLBACK]
    FGS --> L[Live Firebase listeners:<br/>schedules, DEVICES, .info/connected]
    TMR --> L
    L --> CHK[checkLive every 10 s<br/>and on every change]
    CHK --> OK{Data loaded<br/>and online?}
    OK -->|no| Skip[skip: never queue<br/>a stale command]
    OK -->|yes| PLAN[planDevice<br/>scheduleLogic.ts]
    BF --> GET[read schedules + device once] --> PLAN
    PLAN --> UPD[(One multi-path update<br/>DEVICES + schedules)]
```

- **Starts** in [contexts/GeyserContext.tsx](contexts/GeyserContext.tsx) when a device is claimed.
- **Stops** on unclaim and on logout ([contexts/AuthContext.tsx](contexts/AuthContext.tsx)).
- **On open**, [app/_layout.tsx](app/_layout.tsx) calls `cleanUpBackgroundTasks()` to remove the old app's background tasks.
- **Reading data:** it uses **live listeners**, so the 10-second checks don't download anything new. The data is already on the phone.
- **Offline:** when the phone is offline it does nothing, so no command gets queued and sent at the wrong time.
- **Android 14+ background service:**
  - Needs a declared type. We use `specialUse`, declared by the config plugin [plugins/withBackgroundActions.js](plugins/withBackgroundActions.js).
  - We don't use `dataSync`, because Android 15 limits it to 6 hours a day.
  - Android 13+ asks the user for notification permission.

**Phone settings for reliable background runs (Samsung):** Settings → Apps → Smart IoT Geyser → Battery → **Unrestricted**, and add the app to **Never sleeping apps**.

**Limits:**
- Nothing runs while the phone is off.
- After a phone restart, the 10-second service starts only once the app is opened; until then the 15-minute fallback runs.
- If several phones are logged into the same geyser, each runs the scheduler. This is harmless, because they use the same rules and write the same result.

---

## 7. Cloud Function (ready, not deployed)

| File | Job |
| --- | --- |
| [functions/src/index.ts](functions/src/index.ts) | `runSchedules`. Cloud Scheduler runs it every minute (one job for all users, `us-central1`, max 1 instance, no retries). It reads all `schedules`, reads each device, runs `planDevice` and writes everything in **one** multi-path update. Devices without an owner are skipped. |
| [functions/src/scheduleLogic.ts](functions/src/scheduleLogic.ts) | The shared rules (no Firebase code inside, so they can be tested and also used by the app). |
| [functions/src/scheduleLogic.test.ts](functions/src/scheduleLogic.test.ts) | 35 tests: `cd functions && npm test` |
| [functions/package.json](functions/package.json), [functions/tsconfig.json](functions/tsconfig.json) | The function's own libraries and TypeScript settings (Node 22). |
| [firebase.json](firebase.json), [.firebaserc](.firebaserc) | Deploy **functions only**, to project `niesmartiotgeyser`. No database rules. |

The `functions/` folder is excluded from the app's TypeScript check and lint. The app's Metro bundler still includes `scheduleLogic.ts`, because the local scheduler imports it.

---

## 8. How to switch to the Cloud Function

```mermaid
flowchart LR
    A[1. Blaze plan] --> B[2. Test the rules] --> C[3. Deploy function] --> D[4. Check logs] --> E[5. App: mode = cloud] --> F[6. Build + install new APK]
```

**1. Upgrade Firebase to the Blaze plan.** Firebase console → ⚙️ → *Usage and billing* → *Modify plan* → Blaze. A real debit or credit card is needed; virtual cards are often refused.
- Normal use stays inside the free quota: 43,200 runs a month, against 2 million free; Cloud Scheduler gives 3 free jobs.
- Still, set a **budget alert**, for example $1, in Google Cloud → Billing → Budgets.

**2. Test the rules:**
```bash
cd functions
npm ci
npm test          # all 35 tests must pass
```

**3. Deploy only the function** (from the project root):
```bash
npx firebase-tools login          # or: login --reauth if the login expired
npx firebase-tools deploy --only functions
```
- Allow it to enable the Cloud Functions, Cloud Build and Cloud Scheduler APIs if asked.
- **Always use `--only functions`.** Never deploy database rules until the ESP32's sign-in method is known (see 5.3).

**4. Check it runs:** Firebase console → Functions → `runSchedules` → Logs. A line appears every minute; changes show as `Device X: ...`.

**5. Switch the app** in [constants/scheduler.ts](constants/scheduler.ts):
```ts
export const SCHEDULER_MODE: 'local' | 'cloud' = 'cloud';
```
In cloud mode:
- `startLocalScheduler()` does nothing, so there's no background service and no notification;
- the old background task is removed when the app opens;
- the "test mode" banner on the Schedules screen disappears.

**6. Build and install a new APK** (see [section 12](#12-building-and-running)) on **every** phone.
- Until a phone gets the new APK, it keeps running the local scheduler alongside the cloud one.
- That is mostly harmless (same rules), but the two can write at slightly different moments.
- Do steps 3 and 6 on the same day.

**Optional clean-up after the switch:**
- remove `react-native-background-actions`, the plugin in `app.json`, and the `FOREGROUND_SERVICE_SPECIAL_USE` / `POST_NOTIFICATIONS` permissions;
- keep `localScheduler.ts` as a fallback.

**To go back to local:** set `'local'`, rebuild the APK, and run:
```bash
npx firebase-tools functions:delete runSchedules
```

---

## 9. Other app changes

**Schedules screen** ([app/settings/scheduling.tsx](app/settings/scheduling.tsx))
- One-page list showing each schedule's time (with "next day" for overnight ones), days, temperature and a mode icon.
- Status per schedule: **Running now**, **Disabled**, **Synced** or **Waiting to sync**.
- Buttons per schedule: edit, enable/disable, delete.
- Banners: test mode and offline.

**Schedule editor**
- [components/ScheduleEditorSheet.tsx](components/ScheduleEditorSheet.tsx): bottom sheet with
  - From/To time, with "Runs for X min";
  - day buttons, none selected by default;
  - round temperature buttons;
  - mode buttons;
  - an overlap warning.

  Drag the top bar down to close it (Gesture Handler + Reanimated).
- [components/ClockTimePicker.tsx](components/ClockTimePicker.tsx): clock-face time picker in the app's colours, with an AM/PM toggle.

**Home** ([app/(tabs)/index.tsx](app/(tabs)/index.tsx))
- The "Online/Offline" label is replaced by icons:
  - a green **Wi-Fi** icon = the **phone** is online;
  - a 🔥 / ⚡ **mode icon** while `Geyser_state` is `true`;
  - **no icons** when offline.
- The schedule count is live.

**Offline guard**
- [contexts/GeyserContext.tsx](contexts/GeyserContext.tsx) tracks `.info/connected`.
- When offline, on/off, temperature and mode commands are blocked and [components/NoInternetPopup.tsx](components/NoInternetPopup.tsx) shows.
- Schedule edits made offline are saved and synced later.

**Temperature screen** ([app/(tabs)/set_temp.tsx](app/(tabs)/set_temp.tsx))
- Fixed the 40 ↔ 60 flicker: it syncs only when the target changes, and ignores slider events the app causes itself.
- Old Firebase listeners are now really removed.

**Logout** ([app/(tabs)/settings.tsx](app/(tabs)/settings.tsx), [contexts/AuthContext.tsx](contexts/AuthContext.tsx)): warns if schedule changes are not synced yet, then stops the scheduler and clears local schedule data.

**Buttons** ([components/GradientButton.tsx](components/GradientButton.tsx)): text stays on one line and shrinks to fit on phones with a large font setting.

**Usage numbers:** the old phone-only estimate (first moved to `usageService.ts`) has been **replaced** by real usage tracking. See [§15](#15-usage-tracking-gas--electric-time).

**Old notes** (the 20 `*_SUMMARY/GUIDE/FIX.md` files) moved to [docs/old/](docs/old/README.md).

---

## 10. Original bugs: fixed and still open

Numbers match [Understanding.md § 12](Understanding.md#12-bugs-to-fix).

| # | Bug | Status |
| --- | --- | --- |
| B1 | Geyser Management crashes (MockGeyserContext) | ❌ Open. The screen is not linked from anywhere in the app, so users can't reach it. To be replaced by a real "My Geyser" screen. |
| B2 | Login not kept after restart | ❌ Open |
| B3 | Schedules still control an unclaimed device | ✅ Fixed: unclaim stops the scheduler and deletes the device's schedules |
| B4 | Scheduler overwrote `current_Temp` | ✅ Fixed: the old service was removed |
| B5 | Any user can control any geyser (rules) | ❌ Open on purpose (rules left open, see 5.3) |
| B6 | Device check before signup vs. rules | ❌ Open |
| B7 | Schedules run twice or are skipped | ✅ Fixed: one scheduler, time-window rules, `lastStartDate` |
| B8 | `cancelAllNotifications` does not exist | ✅ Fixed (code removed) |
| B9 | 12 AM schedules end at noon | ✅ Fixed (24-hour times) |
| B10 | Usage time over-counts | ✅ Fixed: replaced by real gas/electric tracking from `Heat_source` (§15) |
| B11 | Temperature dial jumps back | ✅ Fixed |
| B12 | Login always says "Login failed" | ✅ Fixed: shows the real reason (§16) |
| B13 | Stale context in `geyserControlService` | ✅ Fixed (service removed) |
| B14 | Claiming not atomic | ❌ Open |
| B16 | "Online/Offline" really meant on/off | ✅ Replaced by the Wi-Fi and mode icons |
| B18 | Profile / change password / feedback forms do nothing | ✅ Profile name and password change fixed (§16). ❌ Feedback still does not send. |
| B15, B17, B19–B27 | Low priority | ❌ Open, except the unused `realtimeDbService` and old create screen, which are deleted |

Also found and fixed: the Firebase device listener in `GeyserContext` was never unsubscribed (it leaked listeners).

---

## 11. Every file that changed

**New files**

| File | Purpose |
| --- | --- |
| `functions/` (whole folder) | Cloud Function + shared rules + tests |
| [firebase.json](firebase.json), [.firebaserc](.firebaserc) | Firebase deploy settings (functions only) |
| [constants/scheduler.ts](constants/scheduler.ts) | `SCHEDULER_MODE` switch |
| [services/localScheduler.ts](services/localScheduler.ts) | Local scheduler |
| [services/usageTracker.ts](services/usageTracker.ts) | Counts gas/electric heating time into Firebase `usage/` |
| [functions/src/usageLogic.ts](functions/src/usageLogic.ts), [usageLogic.test.ts](functions/src/usageLogic.test.ts) | Usage rules (shared, like `scheduleLogic`) + 18 tests |
| [components/TemperatureDial.tsx](components/TemperatureDial.tsx) | Home dial: target in the centre, progress ring, current-temperature dot |
| [components/TodayUsageCard.tsx](components/TodayUsageCard.tsx) | Home "Today's Usage" card (🔥 gas / ⚡ electric) |
| [docs/testing/Geyser_Test_Sheet.xlsx](docs/testing/Geyser_Test_Sheet.xlsx) | Black-box test sheet (123 tests) |
| [plugins/withBackgroundActions.js](plugins/withBackgroundActions.js) | Android service type for the background service |
| [components/ScheduleEditorSheet.tsx](components/ScheduleEditorSheet.tsx) | Create/edit schedule sheet |
| [components/ClockTimePicker.tsx](components/ClockTimePicker.tsx) | Clock time picker |
| [components/NoInternetPopup.tsx](components/NoInternetPopup.tsx) | Offline popup |
| [.npmrc](.npmrc) | `legacy-peer-deps=true`, needed by the EAS build server |
| [docs/firebase/database.rules.live-backup.json](docs/firebase/database.rules.live-backup.json) | Backup of the live database rules |
| [docs/old/README.md](docs/old/README.md) | Explains the old notes folder |
| [services/notifications.ts](services/notifications.ts) | Notifee wrapper: channels, "Geyser added" notification, high-temperature alarm, permission checks |
| [services/tempAlertMonitor.ts](services/tempAlertMonitor.ts) | Watches `current_Temp` and raises/clears the alarm |
| [services/welcomeNotification.ts](services/welcomeNotification.ts) | Shows "Geyser added successfully" once per account |
| [services/permissionsSetup.ts](services/permissionsSetup.ts) | Remembers whether the permissions screen was done |
| [functions/src/tempAlertLogic.ts](functions/src/tempAlertLogic.ts), [tempAlertLogic.test.ts](functions/src/tempAlertLogic.test.ts) | Alarm rules (100 °C on, 95 °C reset, sensor-error check) + tests |
| [app/high-temp-alert.tsx](app/high-temp-alert.tsx) | Red full-screen warning (TURN GEYSER OFF / I've checked it) |
| [app/permissions.tsx](app/permissions.tsx) | First-start permissions screen |
| [plugins/withHighTempAlarm.js](plugins/withHighTempAlarm.js) | Lets the warning screen show over the lock screen and wake the phone |
| [functions/src/usageStats.ts](functions/src/usageStats.ts), [usageStats.test.ts](functions/src/usageStats.test.ts) | Week/month/year totals, averages and comparison + tests |
| [components/UsageCharts.tsx](components/UsageCharts.tsx) | Stacked bar chart, area chart and donut (react-native-svg) |
| [docs/testing/usage-test-data.json](docs/testing/usage-test-data.json) | Fake usage history for testing the charts ([§18](#18-energy-usage-screen)) |
| `Updated_Understanding.md` | This file |

**Changed files**

| File | What changed |
| --- | --- |
| [services/scheduleService.ts](services/scheduleService.ts) | Rewritten: Firebase storage, offline cache + outbox, migration, end time, overlap check, time helpers, `clearLocalData` |
| [app/settings/scheduling.tsx](app/settings/scheduling.tsx) | New schedule page |
| [contexts/GeyserContext.tsx](contexts/GeyserContext.tsx) | Online state, offline guard, manual change clears the schedule, `Geyser_state`/`beforeSchedule`/`Heat_source` fields, scheduler and usage tracker start/stop, unclaim deletes `usage/`, listener leak fix; starts/stops the temperature alarm monitor and the "Geyser added" notification |
| [contexts/AuthContext.tsx](contexts/AuthContext.tsx) | Logout stops the scheduler and usage tracker and clears local data; new `updateDisplayName` and `changePassword`; profile created with a transaction (no overwrite); clear sign-up/login error messages |
| [app/claim-device.tsx](app/claim-device.tsx) | 10-second limit on the device check when offline |
| [app/settings/scheduling.tsx](app/settings/scheduling.tsx) | App-style delete confirmation |
| [app/_layout.tsx](app/_layout.tsx) | Removes old background tasks, registers the local scheduler task; registers notification handlers and opens the warning screen |
| [app/(tabs)/index.tsx](app/(tabs)/index.tsx) | Wi-Fi/mode icons (orange Wi-Fi-off icon when offline), offline handling, new dial, Today's Usage card, sensor-error check; bell and high-temperature banner removed; opens the permissions screen once |
| [app/(tabs)/set_temp.tsx](app/(tabs)/set_temp.tsx) | Flicker fix, offline handling |
| [app/(tabs)/mode.tsx](app/(tabs)/mode.tsx) | Offline handling; unapplied choice is reset when leaving the tab; "Current Mode" shows the saved mode |
| [app/auth/login.tsx](app/auth/login.tsx), [app/auth/signup.tsx](app/auth/signup.tsx) | Scroll above the keyboard; login no longer logs the password; email and 11-digit phone checks; real error messages |
| [app/settings/profile.tsx](app/settings/profile.tsx) | Name is really saved; app-style popups; hook-order crash fix |
| [app/settings/change_password.tsx](app/settings/change_password.tsx) | Password is really changed (checks the current one first) |
| [components/ScheduleEditorSheet.tsx](components/ScheduleEditorSheet.tsx) | Blocks exact duplicate schedules |
| [app/(tabs)/settings.tsx](app/(tabs)/settings.tsx) | Logout warning for unsynced changes; Notifications item removed; new **Energy Usage** item |
| [app/geyser-management.tsx](app/geyser-management.tsx) | Missing import |
| [components/GradientButton.tsx](components/GradientButton.tsx) | One-line, shrink-to-fit text |
| [app.json](app.json) | Background service + notification permissions, plugin, linked to the new Expo account; `USE_FULL_SCREEN_INTENT` permission and the `withHighTempAlarm` plugin |
| [app/settings/energy.tsx](app/settings/energy.tsx) | Rewritten as the Energy Usage screen |
| [components/TodayUsageCard.tsx](components/TodayUsageCard.tsx) | Tapping it opens Energy Usage; ⚡ is now blue |
| [app/quickActions/[id].tsx](app/quickActions/[id].tsx) | Notifications entry removed |
| [package.json](package.json), [package-lock.json](package-lock.json) | Added `react-native-background-actions` and `@notifee/react-native` |
| [tsconfig.json](tsconfig.json), [eslint.config.js](eslint.config.js) | Exclude `functions/` |
| [.gitignore](.gitignore) | Ignore the generated `/android` and `/ios` folders |

**Deleted files**

| File | Why |
| --- | --- |
| `services/backgroundScheduleService.ts` | Old exact-minute scheduler (bugs B4, B7, B8) |
| `services/geyserControlService.ts` | Held a stale context (B13) |
| `services/realtimeDbService.ts` | Unused |
| `services/usageService.ts` | Old phone-only usage estimate, replaced by `usageTracker.ts` |
| `components/BackgroundScheduleTest.tsx` | Test screen for the old scheduler |
| `app/settings/scheduling/create.tsx` | Replaced by the bottom sheet |
| `app/notifications.tsx`, `app/settings/notifications.tsx` | In-app notification list and settings, no longer wanted |
| `android/` (whole folder) | Old generated native project; it stopped `app.json` changes from reaching the APK. Now generated by EAS on every build and listed in `.gitignore`. |
| 20 old `.md` notes in the root | Moved to `docs/old/` |

---

## 12. Building and running

**Expo Go (development)**: install the SDK 53 version of Expo Go on the phone, then run:
```bash
npx expo start --go --offline
```

**APK (EAS, free cloud build)**:
```bash
npx eas-cli@latest login            # opens the browser; Google sign-in works
npx eas-cli@latest build --platform android --profile preview
```
- When it finishes, you get a download link and QR code. Install the APK on the phone and allow "Install unknown apps".
- A new APK installs over the old one, and the data stays.
- Every code change needs a new build.
- The project is linked to the Expo account `ahmadfrrs-team` (`eas init`).

---

## 13. Known issues and next steps

1. **✅ Fixed: the old `android/` folder was used for APK builds.**
   - **What happened:** the original project had a generated `android/` folder in git, so EAS skipped `expo prebuild`. Changes in `app.json` (permissions, the `specialUse` service type, the plugin) never reached the first APK.
   - **What was done:** the folder was removed, and `/android` and `/ios` are now in `.gitignore`. EAS now generates them from `app.json` on every build.
   - **Rule:** don't commit `android/` again. Change native settings in `app.json` or a config plugin instead.
2. **Database rules:** lock them down once the ESP32 sign-in method is known (B5, B6, B14).
3. **Hardware:** the ESP32 must write `Geyser_state` and `Heat_source` (see 5.2).
4. **Long-term scheduling** (pick one):
   - the Cloud Function on Blaze (section 8);
   - **Supabase** (free plan, no card; would need moving data and auth);
   - schedules **inside the ESP32** with a real-time clock (works even without internet).
5. **Remaining bugs:** B1, B2 (login not kept), feedback form does not send. (The `-127` / `++187°C` temperature display is fixed: impossible readings now show `--`. B12 and SU-11 are fixed, see §16.)
6. **Testing still to do:** the untested rows in the test sheet (§16).
7. **Planned features:** in-app update button (EAS Update + Firebase `appConfig`), a real "My Geyser" screen, optional "Delete my account" button (removes the login, profile and device link together), optional clean-up of old usage days.
8. **Docs:** update [README.md](README.md) with the scheduling and APK sections above.

---

## 14. Home temperature dial

File: [components/TemperatureDial.tsx](components/TemperatureDial.tsx), used on Home.

```text
            ● 38°           ← dot + small label: CURRENT temperature
         ╭──────╮
       ╱    50°   ╲         ← centre: TARGET temperature ("Target")
      │   TARGET   │
       ╲          ╱         ← ring fills clockwise from 12 o'clock
         ╰──────╯             = current ÷ target (full when current ≥ target)
```

| State | Centre | Ring |
| --- | --- | --- |
| Geyser **ON** | Target temperature, "Target" | Fills from 12 o'clock up to current ÷ target; dot + label at the end |
| Water **hotter** than the target | Target | Full ring in orange (`#F97316`) |
| Geyser **OFF** | Current temperature, "Current" | Grey, no dot |
| **Sensor error** (missing, below −20 °C or above 150 °C, e.g. `-127`) | `--` | Empty |

The high-temperature alarm only uses valid readings ([§17](#17-notifications-and-the-high-temperature-alarm)).

---

## 15. Usage tracking (gas / electric time)

**What it shows:** the Home "Today's Usage" card shows today's heating time: 🔥 gas and ⚡ electric, e.g. `1 hr 2 min`. A row with 0 is hidden unless both are 0 ("No heating yet today").

**Rule:** time is counted while `isOn` is `true` **and** `Heat_source` is `0` (gas) or `1` (electric). It stops when `isOn` becomes `false` or `Heat_source` changes (then a new count starts for the new source).

```mermaid
flowchart LR
    ESP[ESP32] -->|Heat_source 0/1| DEV[(DEVICES/id)]
    DEV --> TR[usageTracker.ts<br/>on every change<br/>+ every 60 s]
    TR -->|transaction| SES[(usage/id/session)]
    TR -->|increment| DAYS[(usage/id/days/date)]
    DAYS --> CARD[TodayUsageCard]
    SES --> CARD
```

| File | Job |
| --- | --- |
| [functions/src/usageLogic.ts](functions/src/usageLogic.ts) | The rules (`planUsage`, `todayUsage`, `splitByDay`, `formatDuration`). No Firebase code, 18 tests. A Cloud Function can reuse it later. |
| [services/usageTracker.ts](services/usageTracker.ts) | Watches the device and writes `usage/`. Started/stopped with the claimed device (GeyserContext), stopped on logout. |
| [components/TodayUsageCard.tsx](components/TodayUsageCard.tsx) | Reads `usage/` and shows today's total, including the session still running. |

**Details:**
- **Who runs it:** the app. In our APK it keeps running with the app closed (the local scheduler's background service keeps the JavaScript alive). In Expo Go, only while the app is open.
- **Nobody watching:** each app writes a heartbeat (`seenAt`) every minute. If no app has seen the geyser for more than 3 minutes, time is counted only **up to the last heartbeat**. It is never guessed.
- **Midnight:** a session that crosses midnight is split between the two days (Pakistan time).
- **Clock:** Firebase **server** time is used, so a wrong phone clock can't skew totals.
- **Several phones:** the session is changed in a Firebase **transaction**, so only one phone closes a count and adds its time; day totals use `increment()`.

---

## 16. Black-box testing and fixes

The test sheet is [docs/testing/Geyser_Test_Sheet.xlsx](docs/testing/Geyser_Test_Sheet.xlsx): 123 tests across every screen, with test data, a Status dropdown (Pass / Fail / Blocked), a Summary sheet and an "Other flaws" sheet.

**First round (2026-11-30):** 86 Pass, 13 Fail, 24 not yet tested. Fixes:

| Test | Problem | Fix |
| --- | --- | --- |
| LO-10 | Keyboard covered the password field; screen couldn't scroll | Login and Sign-up scroll above the keyboard (needed because `edgeToEdgeEnabled` stops Android from resizing the screen) |
| MO-01 | An unapplied mode stayed highlighted after leaving the tab | The choice resets to the saved mode when the tab is opened again; "Current Mode" shows the saved mode |
| ED-03 | An exact copy of another schedule could be saved | Blocked, with a red message naming the matching schedule (partial overlaps are still allowed) |
| SE-03 | Profile said "success" but didn't save | Name saved to `users/{uid}/displayName` and the Firebase Auth profile; app-style popups |
| SE-04 | Password change did nothing | Checks the current password with Firebase, then changes it |
| ST-02 | No notification prompt | Not a bug: Android doesn't ask again after the user blocked it, and Expo Go never asks |
| SE-07 | "Geyser Management" not found | The demo screen is not linked from the app (see B1) |
| FP-02/04 | "Email sent" shown for unknown emails | Kept on purpose: Firebase hides whether an email has an account |

Also: the login screen no longer writes the password to the console log.

**Second round (2026-12-01): Claim Device, Sign-up, Home, Schedules.** Fixes:

| Test | Problem | Fix |
| --- | --- | --- |
| CL-08 | Offline, "Checking…" spun until the internet came back | The check gives up after 10 s: "No internet connection. Check your connection and try again." |
| SU-04 | `ali@` and `@gmail.com` were accepted (only checked for `@`) | Proper format check `name@domain.tld`, same as Login |
| SU-05 | Any phone of 10+ characters was accepted | Exactly **11 digits** (e.g. `03001234567`); spaces and dashes are removed before saving |
| SU-12 | Phone number (sometimes name) not saved after sign-up | A race: the login listener wrote a blank `users/{uid}` at the same moment as sign-up. It now uses a **transaction** that only creates the record if none exists, and sign-up **merges** (`update`) instead of replacing, so `claimedDeviceId` is never wiped |
| SU-11 | Generic "Sign up failed" + Expo's red error box | Clear messages per Firebase error (email already used, invalid email, weak password, no internet); expected failures are logged quietly |
| B12 | Login always said "Login failed" | Shows the real reason (e.g. "Invalid email or password", "Network error") |
| HO-04 | No icon when the phone is offline | Orange **Wi-Fi-off** icon on the Geyser Status card |
| SC-05 | Delete used the plain Android popup | App-style popup "Delete schedule?" with a red Delete button, plus an app-style "Delete failed" message |

**Testing tips learned:**
- **Test devices:** add an entry under `DEVICES` by hand (e.g. `TEST_GEYSER_01` with `isOn`, `target_Temp`, `current_Temp`, `mode`, and **no** `userId`). Each sign-up claims it; delete its `userId` to reuse it.
- **Deleting a test account:** delete it in Firebase **Authentication → Users**. Deleting only `users/{uid}` in the database leaves the login working, and the app re-creates an empty profile on the next login.
- **Expo Go can't reach the PC** ("This site can't be reached"): set the Wi-Fi to **Private** in Windows (or allow TCP port 8081 in the firewall), keep the phone on the same Wi-Fi, and scan the QR code inside Expo Go.

**Still to test:** FP-03/05, ST-03, RU-11 to RU-13, SE-05/06, GE-07.

---

## 17. Notifications and the high-temperature alarm

The old **in-app** notifications were removed: the bell on Home, the Notifications screen, the Notifications item in Settings and its Quick Action. The high-temperature banner on the Home card was removed too.

The phone now shows only **two notifications**, raised **by the app itself** on the phone (no server, no push service). They use [Notifee](https://notifee.app) (`@notifee/react-native`), so they only work in the **APK**, not in Expo Go.

| Notification | When | How it looks |
| --- | --- | --- |
| **Geyser Added Successfully** | Once per account, the first time a geyser is claimed and notifications are allowed (`users/{uid}/geyserAddedNotified` marks it as done) | Normal notification (`geyser-info` channel) |
| **⚠️ High Temperature Warning** | `current_Temp` goes **above 100 °C** (it means the geyser is malfunctioning) | Alarm (`high-temp-alarm` channel): **full-screen** red warning screen, even over the lock screen, wakes the screen, **looping alarm sound** until answered |

**Warning screen** ([app/high-temp-alert.tsx](app/high-temp-alert.tsx)): pulsing icon, live temperature, two buttons:
- **TURN GEYSER OFF** sets `isOn = false` (the ESP32 must react to it);
- **I've checked it** closes the screen.

The Back button is blocked, so one of the two must be pressed.

**Alarm rules** ([functions/src/tempAlertLogic.ts](functions/src/tempAlertLogic.ts), with tests):
- above **100 °C** → alarm, **once**;
- no new alarm until the water has cooled **below 95 °C**, even after "I've checked it" (saved in `@high_temp_alerted:{deviceId}`, so restarting the app doesn't ring again);
- sensor errors (missing, below −20 °C, above 150 °C, e.g. `-127`) are ignored.

**Who watches the temperature:** [services/tempAlertMonitor.ts](services/tempAlertMonitor.ts), started with the claimed device in GeyserContext and stopped on logout or unclaim. Like the usage tracker, it keeps running with the app closed in our APK (the scheduler's background service keeps the JavaScript alive). If the phone **force-stops** the app, nothing can warn: that is why the permissions screen asks for battery "Unrestricted".

> **Safety:** the app alarm is a warning only. The ESP32 must have **its own cut-off** for over-temperature.

**Permissions screen** ([app/permissions.tsx](app/permissions.tsx)): shown once after login (until finished or skipped; `@permissions_setup_done`). Each step shows ✅ when done:
1. **Notifications** (Android 13+ asks);
2. **Full-screen alarm** (Android 14+ has a separate setting for it);
3. **Battery: Unrestricted**, so Android doesn't stop the app in the background;
4. **Phone's own sleeping-apps list** (Xiaomi, Oppo, Vivo, Samsung…), only when the phone has one.

The [plugins/withHighTempAlarm.js](plugins/withHighTempAlarm.js) config plugin sets `showWhenLocked` and `turnScreenOn` on the main activity, so the warning screen can appear over the lock screen.

**How to test:** in Firebase, set `DEVICES/{id}/current_Temp` to `"105"` (app open, in the background, or closed). Set it to `"90"` to arm it again.

---

## 18. Energy Usage screen

Open it by tapping the **Today's Usage** card on Home, or **Settings → Geyser → Energy Usage**. File: [app/settings/energy.tsx](app/settings/energy.tsx).

| Part | What it shows |
| --- | --- |
| **Week / Month / Year** switch | Weeks run Monday to Sunday |
| ◀ title ▶ | Go back to earlier periods (not into the future) |
| **Totals card** | Donut (gas / electric share), gas and electric time with %, total, average per day (Week, Month) or per month (Year) |
| **Comparison** | "↑ 12% more than last week so far" (red) / "↓ … less" (green) / "About the same" (within 2 %). A period still running is compared with the **same stretch** of the previous one (e.g. Mon–Wed vs last Mon–Wed) |
| **Chart** | Week and Month: **stacked bars**. Year: **stacked area chart** (stops at the current month). Tap a bar or month for its numbers |
| **List** | "By day" / "By month", newest first |

- **Colours:** gas **orange** `#FB923C`, electric **blue** `#60A5FA` (the Home ⚡ is now blue too).
- **Y axis:** minutes below one hour, otherwise hours.
- **Data:** `usage/{deviceId}/days` (see [§15](#15-usage-tracking-gas--electric-time)), plus the session still running today. Only the dates needed are loaded.

| File | Job |
| --- | --- |
| [functions/src/usageStats.ts](functions/src/usageStats.ts) | Periods, totals, averages, comparison (no Firebase code, tested) |
| [components/UsageCharts.tsx](components/UsageCharts.tsx) | `UsageBarChart`, `UsageAreaChart`, `UsageDonut`, drawn with `react-native-svg` (no new chart library) |

**Test data:** [docs/testing/usage-test-data.json](docs/testing/usage-test-data.json) holds 348 days of fake usage (2025-11-01 to 2026-12-02, more in winter). In the Firebase console, open `usage/{deviceId}/days`, then ⋮ → **Import JSON**.

> ⚠️ Import **replaces** everything under `days`, including real usage. Use a test device.
