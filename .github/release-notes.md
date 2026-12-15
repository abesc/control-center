## Download

| Computer | File |
|---|---|
| Mac with Apple Silicon (M1 or later) | `Control-Center-…-mac-arm64.dmg` |
| Mac with Intel | `Control-Center-…-mac-x64.dmg` |
| Windows 10/11 | `Control-Center-…-win-x64.exe` |

### First launch on a Mac
The app isn't signed with an Apple Developer ID yet, so macOS blocks it the first time.
Open the `.dmg`, drag **Control Center** to Applications and try to open it. Then:
- macOS 15 or later: System Settings → Privacy & Security → **Open Anyway**.
- macOS 14 or earlier: right-click the app → **Open** → **Open**.

If macOS says the app "is damaged", run this once in Terminal:
`xattr -dr com.apple.quarantine "/Applications/Control Center.app"`

### First launch on Windows
SmartScreen may say "Windows protected your PC": click **More info** → **Run anyway**.
When Windows Firewall asks, allow access on **private networks** so the tablet remote can connect.
