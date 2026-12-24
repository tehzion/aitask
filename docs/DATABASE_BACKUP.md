# Database backup and restore

The Supabase project is on the free plan, which keeps no backups you can
restore. The **Nightly Database Backup** workflow
(`.github/workflows/database-backup.yml`) fills that gap:

- It runs every night at 02:30 Malaysia time. You can also start it by hand
  from Actions → Nightly Database Backup → Run workflow.
- It dumps the `public`, `private`, `auth` and `storage` schemas: all app
  data, sign-in accounts and file records. Uploaded files themselves are not
  included; there are only a few, and they stay in Supabase Storage.
- It checks the dump can be read, encrypts it with AES-256 and keeps it as a
  workflow artifact for 14 days.

The repository is public. The encrypted file can be downloaded by any
signed-in GitHub user, so **the passphrase is the only thing protecting the
data**. Use a long random one and never put it in the repository.

Upgrading Supabase to Pro (daily backups, restored from the dashboard) makes
this job optional. It can then be kept as a second copy or turned off.

## Turning it on (one time)

1. In Supabase, open **Connect** and copy the **Session pooler** connection
   string (port 5432). GitHub runners cannot reach the direct
   `db.<project>.supabase.co` address. Put the database password into it.
2. Make a passphrase of at least 32 characters, for example with
   `openssl rand -base64 36`. Store it in your password manager. Without it a
   backup cannot be opened.
3. In GitHub, open the repository's **Settings → Secrets and variables →
   Actions** and add:
   - `SUPABASE_BACKUP_DB_URL`: the connection string from step 1
   - `SUPABASE_BACKUP_PASSPHRASE`: the passphrase from step 2
4. Run the workflow by hand once and check that it ends green with an
   `aitask-db-…` artifact.

Until both secrets exist, the job fails every night with "No backup was made".

## Restoring

1. Download the artifact from the workflow run and unzip it.
2. Decrypt it (gpg asks for the passphrase):

   ```bash
   gpg --output aitask.dump --decrypt aitask-<stamp>.dump.gpg
   ```

3. Check what it holds:

   ```bash
   pg_restore --list aitask.dump | less
   ```

4. Restore into a **new or empty** Supabase project, never straight over
   production. Use pg_restore 17. First apply the repository's migrations to
   the new project, then load the data only:

   ```bash
   PGOPTIONS='-c session_replication_role=replica' pg_restore --data-only --no-owner \
     --schema=public --schema=private --schema=auth \
     --dbname "<new project session pooler URL>" aitask.dump
   ```

   `session_replication_role=replica` stops the app's guard triggers from
   refusing rows while they load. Check the app on the new project, then point the Vercel
   environment variables at it.

5. To get back a single record without a full restore, load the dump into a
   local Postgres 17 and copy the rows you need.
