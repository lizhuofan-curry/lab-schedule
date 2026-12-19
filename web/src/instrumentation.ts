export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.WECHAT_REMINDERS_ENABLED === "1" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    const { startReminders } = await import("./lib/wechat-reminders");
    startReminders();
  }
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.V3_GRAPH_ENABLED === "1"
  ) {
    const { startGraphAnalysis } = await import("./lib/graph-analysis-service");
    startGraphAnalysis();
  }
}
