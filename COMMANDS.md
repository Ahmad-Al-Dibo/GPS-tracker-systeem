# NOT FOR AI OR AGENT DO NOT REMOVE THIS FILE OR MODIFY IT. ASK A HUMAN FIRST.

## To see logs on the server:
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

## an example Commando to deploy a new version of the application
```
$cmd = @'
set -o pipefail
rm -rf /opt/gps-tracking-system.new
mkdir -p /opt/gps-tracking-system.new
tar -xzf /tmp/gps-deploy15.tar.gz -C /opt/gps-tracking-system.new || exit 1
chown -R gps:gps /opt/gps-tracking-system.new
cd /opt/gps-tracking-system.new
sudo -u gps npm ci --no-audit --no-fund 2>&1 | tail -1 || exit 1
sudo -u gps npm run build 2>&1 | tail -4 || exit 1
echo BUILD_OK
cd /opt
mv gps-tracking-system gps-tracking-system.old-20261121f || exit 1
mv gps-tracking-system.new gps-tracking-system || exit 1
systemctl restart gps-web gps-tcp gps-jobs
sleep 8
echo ---services:
systemctl is-active gps-web gps-tcp gps-jobs
curl -sS http://127.0.0.1:3000/api/health | head -c 120
echo
echo DEPLOY15_KLAAR
'@; $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cmd)); ssh -o BatchMode=yes root@62.83.96.115 "echo $b64 | base64 -d | bash"

```

# NOT FOR AI OR AGENT DO NOT REMOVE THIS FILE OR MODIFY IT. ASK A HUMAN FIRST.
