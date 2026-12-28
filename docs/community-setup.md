# Setting up the Community

The Community needs a small database with sign-in. These steps use [Supabase](https://supabase.com), whose free plan is enough to start. Until step 4 is done the app shows no Community page.

## 1. Make the database

1. Create a Supabase project.
2. Open **SQL Editor**, paste all of [`supabase/schema.sql`](../supabase/schema.sql), and run it once.

## 2. Let players sign in with Google

1. In the Supabase dashboard, open **Authentication → Providers → Google** and copy the callback URL.
2. In the [Google Cloud console](https://console.cloud.google.com/), create a project and open **Google Auth Platform**. Fill in **Branding**, and under **Audience** choose external users and publish the app, or only test users can sign in.
3. Under **Clients**, create a **Web application** client. Authorized JavaScript origin: `https://ethanbrownecon.github.io`. Authorized redirect URI: the callback URL from step 1.
4. Paste the client ID and secret into the Google page in Supabase and turn it on. The secret goes only there.

Supabase's own sign-in emails reach only members of your Supabase team, so email sign-in would need a separate mail service.

## 3. Allow the app's address

Under **Authentication → URL Configuration**, set both the Site URL and a redirect URL to `https://ethanbrownecon.github.io/six-string-notebook/`.

## 4. Switch it on

Put the project URL and the **publishable** key in [`community-config.js`](../community-config.js). Both are meant to be public. Never put a secret or service key in this repository.

## Looking after it

- **Reports:** in the SQL Editor, run `select * from private.report_queue;`. Three reports hide a version until you decide. The app does not notify you, so look now and then.
- **Keep a version:** in the `versions` table, set `hidden` to false and `reviewed` to true.
- **Take one down:** set `hidden` to true, or delete the row.
- **Stop a player:** set `blocked` to true in `profiles`.
- **Rights requests:** people without an account are sent to `contact` in `community-config.js`, which is the repository's issues page. In the US, protection from copyright claims over what users post also needs an agent [registered with the Copyright Office](https://www.copyright.gov/dmca-directory/), $6 for three years. This is not legal advice.
- **Pausing:** free Supabase projects pause after a week without use. Restore them from the dashboard.
