/*
 * Deployment configuration for PostGUI, loaded by index.html before the application.
 *
 * This file is deliberately a no-op in the repository: with nothing set, the application
 * uses the configuration compiled into the bundle from `src/data/config.json`, which is
 * what every build in this programme has done and what the tests expect.
 *
 * A deployment replaces it. Assign an object with the same shape as `src/data/config.json`
 * and it wins over the bundled one; it is validated against the same Zod schema, and an
 * unreadable override falls back to the bundled configuration rather than to nothing.
 *
 *   window.__POSTGUI_CONFIG__ = {
 *     "databases": [
 *       { "title": "My database", "url": "https://postgrest.example.org", ... }
 *     ]
 *   };
 *
 * The Docker image writes this file at container start from the POSTGUI_CONFIG environment
 * variable or from a config.json mounted at /config.json. See docs/adr/0002-deployment.md.
 */
