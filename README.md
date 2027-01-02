# Clinic Ledger

Patient records, treatment estimates and payment tracking for a dental clinic.
Static pages in `public/`, small serverless API routes in `api/`, data in Supabase (Postgres).

## How it works

- One login (username and password kept in Vercel environment variables, not in the code).
- Search a patient by name or phone, see treatments and payment history, record payments.
- Payments go to the oldest open treatment first (or one you pick). A treatment closes when its balance reaches zero.
- A new treatment for a patient who already owes money is added to the same running balance.
- Reports: unpaid patients (print or CSV), collections by date range, dashboard, weekly backup.

The browser never talks to the database. Every request goes through `api/`, which checks a signed
login cookie first, so the database keys are never exposed.

## Set up (about 20 minutes)

### 1. Database
Supabase -> SQL Editor -> New query, then run these in order:
1. `supabase/retire_old_test_tables.sql` - only if the project already has tables called `patients`, `treatments` or `payments` from an earlier attempt. It renames them (nothing is deleted), locks them, and refuses to run if they contain data.
2. `supabase/schema.sql` - creates the clinic tables, balance views and payment functions, and locks them so only the website's server can use them. It touches nothing else in the project.

### 2. Environment variables
In Vercel -> your project -> Settings -> Environment Variables, add these for Production (and Preview if you want):

| Name | Value |
|---|---|
| `SUPABASE_URL` | Supabase -> Project Settings -> API -> Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | the **secret / service_role** key from the same page |
| `ADMIN_USERNAME` | the username your brother will type |
| `ADMIN_PASSWORD` | a long, unique password |
| `SESSION_SECRET` | 32+ random characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `CLINIC_NAME` | shown on the sidebar and receipts |

### 3. Deploy
1. Put all these files in your GitHub repository (replace the sample site) and push.
2. Vercel deploys automatically. In Project Settings -> General, Framework Preset should be **Other**.
   (`vercel.json` already sets the output folder to `public`.)
3. After adding or changing environment variables, redeploy once so they take effect.

### Try it on your computer first (optional)
```
npm install
npm install -g vercel
cp .env.example .env.local   # fill it in
vercel dev
```

## Validation (three layers)
- **In the browser:** every form checks each field as you leave it, shows the problem under the field, and sends nothing until it is fixed. Payment amounts are checked against the balance of the chosen treatment.
- **On the server:** every route re-checks everything (types, lengths, characters, phone format, amounts with at most 2 decimals, real dates). Nothing from the browser is trusted.
- **In the database:** constraints and functions refuse bad data even if something else slips through (for example amounts above 1 crore, a closed treatment without a close date, an estimate below what was already paid).
- **Double clicks and retries:** each payment and new treatment carries a one-time key, so pressing Save twice, or retrying after a dropped connection, records it once.

## Good practice
- Never commit `.env` files or the service_role key.
- Download a backup from the Backup page every week. The free Supabase plan has no automatic backups
  and pauses a project after a week without activity.
- Change the password if anyone who knew it leaves.
- Patient data is sensitive personal data. India's DPDP rules take full effect on 13 May 2027; the app
  records patient consent at registration, but you are responsible for the rest of your obligations.
