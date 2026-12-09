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
  panel.className = 'callout green';
  const instruction = document.createElement('p');
  instruction.textContent = 'Entre com sua conta Google institucional @estudante.ifms.edu.br para continuar.';
  const login = document.createElement('button');
  login.type = 'button';
  login.className = 'btn btn-green';
  login.textContent = 'Fazer login com o Google';
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  panel.append(instruction, login, message);
  form.before(panel);
  bindIfmsGoogleLogin(login, message, getClient, page, 'estudante.ifms.edu.br');
  try {
    const client = await getClient();
    const { data } = await client.auth.getUser();
    const email = data.user?.email?.toLowerCase() || '';
    if (!/^[^@\s]+@estudante\.ifms\.edu\.br$/.test(email)) return false;
    if (!data.user.identities?.some(identity => identity.provider === 'google' &&
      identity.identity_data?.email_verified === true &&
      identity.identity_data?.email?.toLowerCase() === email)) return false;
    emailInput.defaultValue = email;
    emailInput.value = email;
    emailInput.readOnly = true;
    instruction.textContent = `Conta institucional: ${email}`;
    login.textContent = 'Trocar conta Google';
    form.hidden = false;
    return true;
  } catch {
    message.textContent = 'Não foi possível verificar a sessão. Tente entrar novamente.';
    return false;
  }
}
