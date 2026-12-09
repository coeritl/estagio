export function bindIfmsGoogleLogin(button, message, getClient, page, domain = 'ifms.edu.br') {
  const params = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  if (params.has('error') || query.has('error')) {
    message.textContent = `O login Google não foi concluído. Tente novamente com sua conta @${domain}.`;
  }
  button.addEventListener('click', async () => {
    button.disabled = true;
    message.textContent = 'Abrindo o login do Google…';
    try {
      const client = await getClient();
      if (!client) throw new Error();
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: new URL(page, location.origin).href,
          queryParams: { hd: domain, prompt: 'select_account' }
        }
      });
      if (error) throw error;
    } catch {
      message.textContent = 'Não foi possível abrir o login do Google. Tente novamente.';
      button.disabled = false;
    }
  });
}

export async function gateStudentForm(form, emailInput, getClient, page) {
  form.hidden = true;
  const panel = document.createElement('div');
  panel.className = 'student-sign-in';
  const title = document.createElement('h2');
  title.textContent = 'Entre para abrir o formulário';
  const instruction = document.createElement('p');
  const domain = document.createElement('strong');
  domain.textContent = '@estudante.ifms.edu.br';
  instruction.append('O formulário aparecerá após você entrar com sua conta Google institucional ', domain, '.');
  const login = document.createElement('button');
  login.type = 'button';
  login.className = 'student-google-button';
  login.innerHTML = `<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" focusable="false">
    <path fill="#4285f4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5h6.6c3.9-3.6 6.1-8.8 6.1-14.9z"/>
    <path fill="#34a853" d="M24 44c5.5 0 10.2-1.8 13.5-4.9l-6.6-5a12.4 12.4 0 0 1-18.4-6.5H5.7v5.2A20 20 0 0 0 24 44z"/>
    <path fill="#fbbc05" d="M12.5 27.6a12 12 0 0 1 0-7.2v-5.2H5.7a20 20 0 0 0 0 17.6z"/>
    <path fill="#ea4335" d="M24 11.9c3 0 5.7 1 7.8 3.1l5.8-5.8A19.3 19.3 0 0 0 24 4 20 20 0 0 0 5.7 15.2l6.8 5.2A12 12 0 0 1 24 11.9z"/>
  </svg>`;
  const label = document.createElement('span');
  label.textContent = 'Fazer login com o Google';
  login.append(label);
  const message = document.createElement('p');
  message.className = 'student-sign-in-status';
  message.setAttribute('role', 'status');
  const help = document.createElement('p');
  help.className = 'student-sign-in-help';
  const ti = document.createElement('a');
  ti.href = 'mailto:serti.tl@ifms.edu.br';
  ti.textContent = 'serti.tl@ifms.edu.br';
  help.append('Problemas para acessar o e-mail institucional? Procure a TI do campus pelo e-mail ', ti, '.');
  panel.append(title, instruction, login, message, help);
  (document.querySelector('#student-form-notices') || form).before(panel);
  bindIfmsGoogleLogin(login, message, getClient, page, 'estudante.ifms.edu.br');
  try {
    const client = await getClient();
    const { data } = await client.auth.getUser();
    const email = data.user?.email?.toLowerCase() || '';
    if (!/^[^@\s]+@estudante\.ifms\.edu\.br$/.test(email)) {
      if (email) message.textContent = 'Selecione sua conta institucional de estudante para continuar.';
      return false;
    }
    if (!data.user.identities?.some(identity => identity.provider === 'google' &&
      identity.identity_data?.email_verified === true &&
      identity.identity_data?.email?.toLowerCase() === email)) {
      message.textContent = 'Entre novamente com o Google para confirmar seu e-mail institucional.';
      return false;
    }
    emailInput.defaultValue = email;
    emailInput.value = email;
    emailInput.readOnly = true;
    instruction.textContent = `Conta institucional: ${email}`;
    label.textContent = 'Trocar conta Google';
    message.textContent = '';
    panel.classList.add('signed-in');
    form.hidden = false;
    return true;
  } catch {
    message.textContent = 'Não foi possível verificar a sessão. Tente entrar novamente.';
    return false;
  }
}
