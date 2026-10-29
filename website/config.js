// Where the demo form sends its leads. Edit these two lines for your deployment.
//
//   API_URL     the address of your CRM server (no trailing slash)
//   PUBLIC_KEY  a PUBLISHABLE key (pk_live_...) made in the CRM under
//               Settings > Integrations > Website lead capture.
//               Lock it to this website's address under "Allowed origins".
//
// A publishable key is meant to be visible in the page. It can only create a lead
// on one record type, only from the website you listed, at a limited rate.
// NEVER put a secret key (sk_live_...) in this file.
window.CRM_SITE = {
  API_URL: 'https://app.visionnextechnologies.com',
  PUBLIC_KEY: '',
};
