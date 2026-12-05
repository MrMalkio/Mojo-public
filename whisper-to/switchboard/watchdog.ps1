# Switchboard watchdog: runs forever, hidden; start it at login.
# Every 10 minutes: if any queued whisper is older than 10 minutes, raise an alert so the
# operator knows the Switchboard drain session is not running.
#   powershell -WindowStyle Hidden -File watchdog.ps1 [-HeimdallPeer <peer>]
param([string]$HeimdallPeer = "")
$queue = Join-Path $PSScriptRoot "queue"
$alertLog = Join-Path $PSScriptRoot "ALERTS.log"
$hb = Join-Path $PSScriptRoot "HEARTBEAT.txt"
while ($true) {
  try {
    if (Test-Path $queue) {
      $stale = Get-ChildItem $queue -Filter *.json -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-10) }
      if ($stale) {
        # Heartbeat distinguishes never-started vs died vs up-but-failing.
        $state = "NEVER STARTED - create the Switchboard session (SWITCHBOARD.md bootstrap)"
        if (Test-Path $hb) {
          if ((Get-Item $hb).LastWriteTime -gt (Get-Date).AddMinutes(-35)) {
            $state = "UP but failing deliveries - check failed\LOG.md"
          } else {
            $state = "DIED (heartbeat stale) - restart the Switchboard session"
          }
        }
        $line = "$(Get-Date -Format o) SWITCHBOARD $state | $($stale.Count) whisper(s) queued >10min: $(($stale | Select-Object -First 3 -ExpandProperty Name) -join ', ')"
        Add-Content -Path $alertLog -Value $line -Encoding utf8
        # Optionally surface via Heimdall mail so any fleet agent or status check sees it.
        if ($HeimdallPeer) {
          try { & heimdall mail send $HeimdallPeer -m "WHISPER SWITCHBOARD $state. $($stale.Count) undelivered item(s) >10min old. See whisper-to/switchboard/SWITCHBOARD.md." 2>$null } catch {}
        }
      }
    }
  } catch {}
  Start-Sleep -Seconds 600
}
