!macro customInstall
  ; Append $INSTDIR\resources\bin to user PATH (idempotent) without third-party NSIS plugins
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$bin = Join-Path ''$INSTDIR'' ''resources\bin''; $$cur = [Environment]::GetEnvironmentVariable(''Path'', ''User''); if (-not $$cur) { $$cur = '''' }; $$parts = $$cur -split '';'' | Where-Object { $$_ -and ($$_ -ne $$bin) }; $$next = ($$parts + $$bin) -join '';''; [Environment]::SetEnvironmentVariable(''Path'', $$next, ''User'')"'
!macroend

!macro customUnInstall
  ; Remove $INSTDIR\resources\bin from user PATH cleanly
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$bin = Join-Path ''$INSTDIR'' ''resources\bin''; $$cur = [Environment]::GetEnvironmentVariable(''Path'', ''User''); if ($$cur) { $$parts = $$cur -split '';'' | Where-Object { $$_ -and ($$_ -ne $$bin) }; [Environment]::SetEnvironmentVariable(''Path'', ($$parts -join '';''), ''User'') }"'
!macroend
