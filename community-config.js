/* Where the Community lives. With url or key empty, the app has no Community page and works as before.
   Both values are public: the rules in supabase/schema.sql protect the data. Never put a secret key here. */
const COMMUNITY_CONFIG = {
  url: 'https://txketpzqgpsdefnoqovs.supabase.co', // Supabase project URL
  key: 'sb_publishable_O0vJQuVeuH8h5P6Kf6TJ6w_TlgCpdgX', // the project's publishable key
  provider: 'google', // how players sign in, as Supabase names it
  contact: 'https://github.com/ethanbrownecon/six-string-notebook/issues', // for rights questions from people without an account
};
