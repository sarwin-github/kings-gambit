# Run from any directory. Keep the server on the loopback interface.
Set-Location -LiteralPath $PSScriptRoot
npm.cmd run dev -- --host 127.0.0.1 --port 5186 --strictPort --open
