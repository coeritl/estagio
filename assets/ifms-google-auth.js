export function bindIfmsGoogleLogin(button, message, getClient, page) {
  const params = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  if (params.has('error') || query.has('error')) {
    message.textContent = 'O login Google não foi concluído. Tente novamente com sua conta @ifms.edu.br.';
  }
  button.addEventListener('click', async () => {
    button.disabled = true;
    message.textContent = 'Abrindo o login do Google…';
    try {
      const client = getClient();
      if (!client) throw new Error();
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: new URL(page, location.origin).href,
          queryParams: { hd: 'ifms.edu.br', prompt: 'select_account' }
        }
      });
      if (error) throw error;
    } catch {
      message.textContent = 'Não foi possível abrir o login do Google. Tente novamente.';
      button.disabled = false;
    }
  });
}
