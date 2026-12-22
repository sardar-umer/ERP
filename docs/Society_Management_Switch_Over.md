# Society Management: switch-over from the Taj ERP to Tovus

After this day, society work is done only in Tovus. The rehearsal of 22 December 2026 used the Taj backup of 30 November 2026 on a local copy.

## Before the day

| What | Who |
|---|---|
| Latest Society Management code is on the live server, switches still off | Developer |
| Approval Master → Approval Authorities: at least one user in each authority that has a stage | Society administrator |
| Approval stages of buyback, cancellation and merger are confirmed | Management |
| Letters → Wording: Acceptance Letter and Transfer Intimation confirmed | Society administrator |
| Roles: "approve" ticked on Society Management for those who verify receipts, change charges and use Finance Link | Administrator |
| Trial buyback, cancellation, upgrade and merger requests in Tovus are finished or deleted | Society staff |
| Finance Link: start date, accounts and banks chosen, or decided that Finance vouchers start later | Finance |
| Staff have tried their daily work in Tovus | Society staff |

## On the day

1. Everybody stops working in the Taj ERP, and its developer makes the society part view only.
2. The Taj developer makes a new backup of `IERP`, `MERPFMS`, `MERPUMS` and `MERPHRMS`, all four at the same time.
3. Make a backup of the live Tovus database.
4. Restore the Taj backup on the Mac, build the new copy, and compare it with Taj. Every line must say "equal"; "LOOK" lines are oddities that are in the Taj ERP itself.
5. Load the copy beside the live tables. Nobody sees it yet.
6. Switch. This takes about a second; the old tables are kept.
7. On the live server set `SOCIETY_PAYMENTS_IN_TOVUS=true` and restart it. From now on nothing is read from the Taj ERP.
8. Check: open three known orders, one account statement and one receipt, and compare them with the Taj ERP.
9. Staff start working in Tovus.

Steps 4 to 6 took under 5 minutes in the rehearsal. The live server will take longer, because the copy goes there over the internet.

```
~/.taj-sql/restore.sh <folder with the .bak files>
node ~/.taj-sql/node/build.js taj_switch_live
node ~/.taj-sql/node/check.js taj_switch_live
node ~/.taj-sql/node/load.js check taj_switch_live production
node ~/.taj-sql/node/load.js load  taj_switch_live production
node ~/.taj-sql/node/load.js swap  taj_switch_live production
```

## Finance vouchers

Turned on separately with `SOCIETY_FINANCE_POSTING=true`, on the switch-over day or later. The start date in Finance Link must be the day it is turned on, and from that day nobody types these entries by hand. Then make the opening balance in Finance Link and have it signed.

## If something is wrong

- Before staff start working: `load.js undo taj_switch_live production`, set `SOCIETY_PAYMENTS_IN_TOVUS=false`, restart. Everything is as it was.
- After work was done in Tovus, undo refuses, because it would lose that work. Problems are then corrected in Tovus.
- `load.js` refuses to switch when the backup is older than the orders in Tovus, when trial requests are open, or when work was already done in Tovus.
- The old tables stay until everything is accepted; then `load.js clean taj_switch_live production` removes them.
