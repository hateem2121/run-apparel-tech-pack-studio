# Set up and open the studio

Follow the [current startup guide](../README.md) for installation, the local demo, optional tools, and production storage. The [example settings file](../.env.example) lists the supported settings.

With demo accounts turned off, use the account menu to set up the first administrator with the one-time secret configured on the server. Use the administrator tools to prepare an invitation. The local email outbox captures that message for testing.

Default local data lives in `.data/storage`. For an existing installation, point the server at its current database and attachment folder before opening it. Check both paths before switching storage. The production server requires a persistent data folder.
