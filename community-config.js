/* Where the Community lives. With url or key empty, the app has no Community page and works as before.
   Both values are public: the rules in supabase/schema.sql protect the data. Never put a secret key here. */
const COMMUNITY_CONFIG = {
  url: '', // Supabase project URL, like https://abcdefgh.supabase.co
  key: '', // the project's publishable key, sb_publishable_…
  provider: 'google', // how players sign in, as Supabase names it
  contact: 'https://github.com/ethanbrownecon/six-string-notebook/issues', // for rights questions from people without an account
};
