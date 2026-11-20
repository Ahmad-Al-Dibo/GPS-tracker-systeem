To see logs on the server:
```
$cmd = @'
echo "=== gps-tcp laatste 25 regels ==="
journalctl -u gps-tcp -n 25 --no-pager | tail -22
echo "=== nginx stream log (poort 5556) ==="
tail -10 /var/log/nginx/gps-tcp.log 2>/dev/null || echo "(nog leeg)"
echo "=== open verbindingen ==="
ss -tnp | grep 5556 | head -5
'@; $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cmd)); ssh -o BatchMode=yes root@62.83.96.115 "echo $b64 | base64 -d | bash"
```