import LoginForm from "./login-form";

// The same build can serve either environment. Do not bake this into client code.
export const dynamic = "force-dynamic";

export default function LoginPage() {
  const trial = process.env.MCP_CONNECT_TRIAL === "1";
  const localTrial = trial && process.env.BETTER_AUTH_URL === "https://127.0.0.1:36443";
  return <LoginForm trial={trial} localTrial={localTrial} />;
}
