const $ = id => document.getElementById(id);
let mode = 'login';
function setMode(next) {
  mode = next;
  const signup = mode === 'register';
  $('usernameField').hidden = !signup;
  $('confirmField').hidden = !signup;
  $('passwordHint').hidden = !signup;
  $('identifier').placeholder = signup ? 'you@example.com' : 'you@example.com or username';
  $('formEyebrow').textContent = signup ? 'CREATE YOUR WORKSPACE' : 'WELCOME BACK';
  $('formTitle').textContent = signup ? 'Create your account' : 'Sign in to CrawlTrace';
  $('formSubtitle').textContent = signup ? 'Set up your local CrawlTrace account to get started.' : 'Enter your credentials to access your workspace.';
  $('submitText').textContent = signup ? 'Create account' : 'Sign in';
  $('switchText').textContent = signup ? 'Already have an account?' : 'New to CrawlTrace?';
  $('switchMode').textContent = signup ? 'Sign in' : 'Create an account';
  $('password').autocomplete = signup ? 'new-password' : 'current-password';
  $('message').textContent = '';
}
$('switchMode').addEventListener('click', () => setMode(mode === 'login' ? 'register' : 'login'));
$('togglePassword').addEventListener('click', () => {
  const input = $('password'); const show = input.type === 'password'; input.type = show ? 'text' : 'password'; $('togglePassword').textContent = show ? 'HIDE' : 'SHOW';
});
$('authForm').addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('message'); message.className = 'message'; message.textContent = '';
  const button = $('submitButton'); button.disabled = true;
  try {
    const password = $('password').value;
    let endpoint, payload;
    if (mode === 'register') {
      if (password !== $('confirmPassword').value) throw new Error('Passwords do not match.');
      endpoint = '/api/auth/register';
      payload = {username: $('username').value.trim(), email: $('identifier').value.trim(), password};
    } else {
      endpoint = '/api/auth/login';
      payload = {identifier: $('identifier').value.trim(), password};
    }
    const response = await fetch(endpoint, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Authentication failed.');
    message.className = 'message success'; message.textContent = mode === 'register' ? 'Account created. Opening your workspace…' : 'Signed in. Opening your workspace…';
    window.location.replace('/');
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});
fetch('/api/auth/me').then(r => { if (r.ok) window.location.replace('/'); }).catch(() => {});
