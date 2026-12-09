export async function verifiedStudentEmail(request: Request, auth: {
  getUser: (token: string) => Promise<{ data: { user: any }; error: unknown }>;
}): Promise<string | null> {
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || token.split(".").length !== 3) return null;
  const { data, error } = await auth.getUser(token);
  const email = data.user?.email?.toLowerCase() || "";
  if (error || !/^[^@\s]+@estudante\.ifms\.edu\.br$/.test(email)) return null;
  // Auth has verified the exact token above.
  const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  if (!claims.amr?.some((method: { method: string }) => method.method === "oauth")) return null;
  const google = data.user.identities?.some((identity: any) =>
    identity.provider === "google" && identity.identity_data?.email_verified === true &&
    identity.identity_data?.email?.toLowerCase() === email);
  return google ? email : null;
}
