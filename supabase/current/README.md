# The database rules as they are now

These files are generated. They show what the database looks like after every migration has run:

- `functions/`: one file per function, with who may call it
- `triggers.sql`: every trigger that runs one of our functions
- `policies.txt`: the row access policies

Nothing is deployed from this folder. It is here to read, and so a review shows a normal before and after.

## Changing a rule

1. Create a migration. Copy the whole function from `functions/`, then edit the copy. Text patches of a live function (`pg_get_functiondef` with `replace`) are refused for new migrations.
2. Replay the migrations on a disposable local stack, with Storage running.
3. Regenerate the folder and commit it with the migration:

```sh
node scripts/export-db-current.mjs --container <supabase_db_... container>
```

The `database` check in CI replays the migrations and fails if this folder is out of date.
