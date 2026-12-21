$ErrorActionPreference = "Stop"
$base = "http://127.0.0.1:8765"
$tokenPath = Join-Path $env:APPDATA "OmniDesk AI\companion.secret"
if (-not (Test-Path $tokenPath)) { Write-Host "FAIL: token not found at $tokenPath. Start local-agent first."; exit 1 }
$token = (Get-Content $tokenPath -Raw).Trim()
$headers = @{ "X-OmniDesk-Token" = $token; "Content-Type" = "application/json" }

function Call($method, $path, $body=$null) {
  $uri = "$base$path"
  if ($body -ne $null) {
    return Invoke-RestMethod -Method $method -Uri $uri -Headers $headers -Body ($body | ConvertTo-Json -Depth 8)
  } else {
    return Invoke-RestMethod -Method $method -Uri $uri -Headers $headers
  }
}

Write-Host "== 1. Health =="
Call GET "/health" | ConvertTo-Json -Depth 5

Write-Host "== 2. Launch Notepad =="
Call POST "/applications/launch" @{ app_name = "notepad" } | ConvertTo-Json -Depth 5
Start-Sleep -Seconds 2

Write-Host "== 3. Focus Notepad =="
try { Call POST "/windows/focus" @{ window_title = "Notepad" } | ConvertTo-Json -Depth 5 } catch { $_.Exception.Message }

Write-Host "== 4. Type text =="
Call POST "/computer/keyboard" @{ action = "type"; text = "OmniDesk screen takeover test $(Get-Date -Format s)" } | ConvertTo-Json -Depth 5
Start-Sleep -Seconds 1

Write-Host "== 5. Capture screen =="
$cap = Call POST "/screen/capture" @{ mode = "full"; include_base64 = $false }
"captured=$($cap.success) width=$($cap.width) height=$($cap.height)"

Write-Host "== 6. Observe screen (OCR/UIA) =="
try { $obs = Call POST "/screen/observe" @{ include_ocr = $true; include_uia = $true; max_ui_elements = 20 }; "ocr_len=$($obs.ocr_text.Length) ui=$($obs.ui_elements.Count)" } catch { "observe failed: $($_.Exception.Message)" }

Write-Host "== 7. Close Notepad =="
try { Call POST "/windows/manage" @{ action = "close"; window_title = "Notepad" } | ConvertTo-Json -Depth 5 } catch { $_.Exception.Message }

Write-Host "DONE (real test)."
