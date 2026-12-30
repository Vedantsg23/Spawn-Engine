// Preloaded into the server under test, so that sign-in works without the real GitHub.
// The OAuth code is the username that GitHub should report.
const realFetch = globalThis.fetch;
const idOf = (login) => [...login.replace('-renamed', '')].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7) % 1e9;

globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://github.com/login/oauth/access_token')) {
    const body = input instanceof Request ? await input.text() : String(init.body);
    return Response.json({ access_token: new URLSearchParams(body).get('code'), token_type: 'bearer', scope: 'read:user,user:email' });
  }
  if (url.startsWith('https://api.github.com/user')) {
    const headers = new Headers(init?.headers ?? input.headers);
    const login = headers.get('authorization').replace(/^bearer /i, '');
    const email = `${idOf(login)}@example.com`;
    if (url.endsWith('/emails')) return Response.json([{ email, primary: true, verified: true }]);
    return Response.json({ id: idOf(login), login, name: login, email, avatar_url: '' });
  }
  return realFetch(input, init);
};
