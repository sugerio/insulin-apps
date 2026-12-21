# Cap Table runbook

What to do when something goes wrong, and the drills that check it would work. It is for a company's app admins (an
Owner or Admin with **Record changes**) and for Insulin Apps' platform operators. Each step names who does it.

- [Backups](#backups)
- [Restore drill](#restore-drill)
- [Suspected tampering](#suspected-tampering)
- [The credential key](#the-credential-key)
- [Rolling back a release](#rolling-back-a-release)

## Backups

Cap Table makes no backups on its own schedule. What exists:

- **The company archive.** An app admin exports it on **Company › System › Company archive** at least once a month;
  **Needs attention** reminds the app admins after 35 days without one. The company keeps each archive encrypted,
  outside Insulin Apps. An archive holds every record and document except holders' tax ids and the Esign connection:
  keep payroll's list of tax ids, so they can be imported again after a restore.
- **The ledger's own evidence.** The transaction chain, the daily checkpoints and the audit log, which **Verify now**
  and the daily checks compare.
- **D1 Time Travel.** The platform operators' tool for the whole database, which holds every organization. A company's
  app admin can't use it; ask the platform operators.

## Restore drill

Each quarter, and after a release that adds a migration, an app admin checks that the latest archive restores:

1. Export the archive on **Company › System**.
2. Open Cap Table in a test organization that has no company, where you are an app admin. Choose **Restore from a Cap
   Table archive**, pick the file and **Give it new ids**: the database already holds the company's own.
3. The restore checks the written company against the archive before it arrives. Then, on **Company › System** of the
   restored company, press **Verify now**, and compare the dashboard, the cap table and one holder's view with the
   company's own.
4. **Abandon it**, typing the company's name: the restored company is archived. Record how long the restore took and
   what the checks said, and delete the drill's copy of the file.

## Suspected tampering

1. **An app admin** freezes the company's records on **Company › System** (**Freeze the records**). Nothing can be
   changed, due items wait and no mail is sent.
2. **An app admin** exports the archive for evidence (an export works while frozen), and keeps the file unchanged.
3. **An app admin** presses **Verify now**. A failed check names what differs: a payload that doesn't match its hash, a
   broken chain, a checkpoint whose rows changed, or a document whose bytes changed. Compare the audit log and the
   earlier archives (each table's digest is in their manifests) to find when it changed.
4. **The platform operators** recover the database with D1 Time Travel to a point before the change, recording the undo
   bookmark. Time Travel moves every organization in the database, so they decide it, with the company's owner.
5. **An app admin** verifies again, and lifts the freeze only once the checks pass.

## The credential key

`CAPTABLE_SEAL_KEY`, a secret of the `production` environment, is the key ring that seals the Esign connection and
holders' tax ids ([architecture.md](architecture.md#identity-and-roles), Sealed values). Without it, the deploy fails.

- **Keep** the ring in the owner's vault. A key lost from the ring loses what it sealed: the Esign connection is
  entered again, and tax ids are imported again from payroll's list.
- **Rotate** by adding a higher version (`v2:<base64 32-byte key>`) to the ring and deploying. Housekeeping re-seals the
  older values to it, 20 a tick. **Company › System** shows how many values each version holds; remove the old version
  only once it holds none, in every company.
- **A missing or malformed ring** seals and opens nothing: the app admins of every company that keeps a sealed value
  get an alert once a day, and **Needs attention** says so.

## Rolling back a release

A merge to insulin-apps `main` releases and deploys, and the deploy applies the release's migrations first. Migrations
only add, and D1 keeps what a newer release wrote, so an older release would meet tables, rows and ledger payloads it
doesn't know, and a release before engine 1.1.0 can't decode a ledger that holds a repurchase recorded in the app.
**Roll forward only:** revert or fix the change in a new pull request, and let it release. While the fix is on its way,
an app admin can freeze an affected company on **Company › System**.
