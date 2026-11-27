# Finance Tracker

Personal expense tracker: a phone web app (PWA) that shows free money, a daily limit and how much is left for today.

- `src/` — app source (vanilla JS + Supabase). `src/calc.js` holds all money calculations, tested in `src/calc.test.js`.
- `supabase/schema.sql` — database tables and access rules (run once in the Supabase SQL Editor).
- `docs/` — built app served by GitHub Pages.

```
npm install
npm test        # calculations
npm run dev     # local, add ?demo to the URL for sample data without signing in
npm run build   # writes docs/
```

Personal data (history files, balances) never goes into this repository.
