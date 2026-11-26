#!/usr/bin/env bash
# End-to-end test against a running n8n with the workflow active.
# Simulates Twilio's form posts; in dry-run mode no texts leave the box.
set -euo pipefail
BASE="${CTS_BASE_URL:-http://localhost:5678/webhook}/cts"
KEY="${CTS_ADMIN_KEY:-dev-admin-key}"
MOBILE="+15555550101"
LANDLINE="+15555550202"
pass=0; fail=0

check() {  # name, haystack, needle
  if grep -qF -- "$3" <<<"$2"; then echo "  ok   $1"; pass=$((pass+1));
  else echo "  FAIL $1"; echo "       wanted: $3"; echo "       got:    ${2:0:400}"; fail=$((fail+1)); fi
}
post() { curl -s -X POST "$BASE/$1" --data-urlencode "${@:2}"; }
form() { local route=$1; shift; local args=(); for kv in "$@"; do args+=(--data-urlencode "$kv"); done; curl -s -X POST "$BASE/$route" "${args[@]}"; }
list() { curl -s "$BASE/list?key=$KEY"; }

echo "1. First call from a mobile opens a ticket and texts the link"
r=$(form voice From=$MOBILE To=+15555550000 CallSid=CA1)
check "TwiML says a ticket was opened" "$r" "opened ticket number"
check "TwiML is XML" "$r" "<Response>"
sleep 1
L=$(list)
TID=$(node -e 'const d=JSON.parse(process.argv[1]);console.log(d.tickets.find(t=>t.phone==="+15555550101").id)' "$L")
TOK=$(node -e 'const d=JSON.parse(process.argv[1]);console.log(d.tickets.find(t=>t.phone==="+15555550101").token)' "$L")
check "ticket exists" "$TID" "T-"
check "text queued with link" "$L" "ticket $TID opened. Reply to this text"

echo "2. Second call reuses the open ticket (no duplicate)"
r=$(form voice From=$MOBILE CallSid=CA2)
check "TwiML says still open" "$r" "is still open"
sleep 1
n=$(node -e 'const d=JSON.parse(process.argv[1]);console.log(d.tickets.filter(t=>t.phone==="+15555550101").length)' "$(list)")
check "still one ticket" "count=$n" "count=1"

echo "3. Text reply with a photo becomes a note"
r=$(form sms From=$MOBILE "Body=Water under the sink" NumMedia=1 MediaUrl0=https://example.com/p.jpg)
check "reply confirms note" "$r" "Added to ticket $TID (1 photo)"

echo "4. Status page shows the note and photo"
r=$(curl -s "$BASE/t?k=$TOK")
check "page shows ticket" "$r" "Ticket $TID"
check "page shows note" "$r" "Water under the sink"
check "page shows photo" "$r" "photo</a>"
r=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/t?k=nope")
check "bad token is 404" "$r" "404"

echo "5. Staff update texts the customer"
r=$(curl -s -X POST "$BASE/update" -H 'Content-Type: application/json' -d "{\"key\":\"$KEY\",\"ticket\":\"$TID\",\"status\":\"scheduled\",\"note\":\"Tech arrives Tue 10am.\"}")
check "update ok" "$r" '"ok": true'
sleep 1
check "customer texted schedule" "$(list)" "update: Scheduled. Tech arrives Tue 10am."
r=$(curl -s -X POST "$BASE/update" -H 'Content-Type: application/json' -d "{\"key\":\"wrong\",\"ticket\":\"$TID\"}")
check "wrong key refused" "$r" "bad key"

echo "6. Resolve, then REOPEN by text"
curl -s -X POST "$BASE/update" -H 'Content-Type: application/json' -d "{\"key\":\"$KEY\",\"ticket\":\"$TID\",\"status\":\"resolved\"}" >/dev/null
sleep 1
check "resolved text offers REOPEN" "$(list)" "Reply REOPEN if it is not fixed."
r=$(form sms From=$MOBILE Body=reopen)
check "reopen confirmed" "$r" "Ticket $TID reopened"
r=$(form sms From=$MOBILE Body=STATUS)
check "STATUS reply" "$r" "Ticket $TID: Open"

echo "7. Landline caller hears the number twice, gets no text"
r=$(form voice From=$LANDLINE LineType=landline CallSid=CA3)
check "number read aloud" "$r" "Your ticket number is"
check "repeated" "$r" "Again, that"
sleep 1
check "no text to landline" "$(list | grep -c "\"to\": \"$LANDLINE\"" || true)" "0"

echo "8. STOP opts out; later updates are not texted"
form sms From=$MOBILE Body=STOP >/dev/null
before=$(list | grep -c "\"to\": \"$MOBILE\"" || true)
curl -s -X POST "$BASE/update" -H 'Content-Type: application/json' -d "{\"key\":\"$KEY\",\"ticket\":\"$TID\",\"status\":\"assigned\"}" >/dev/null
sleep 1
after=$(list | grep -c "\"to\": \"$MOBILE\"" || true)
check "no new text after STOP" "before=$before after=$after" "before=$before after=$before"

echo "9. Press 1 with no fallback number hangs up cleanly"
r=$(form press Digits=1)
check "hangup" "$r" "<Hangup/>"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
