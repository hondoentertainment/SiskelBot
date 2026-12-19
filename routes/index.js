/**
 * Route module index — mounts all extracted route modules.
 *
 * Each route module exports a function: mountXRoutes(app, deps)
 * where `deps` is an object containing shared middleware, helpers, and config
 * that the routes need (apiError, auth middleware, rate limiters, etc.).
 *
 * Usage (in server.js):
 *   import { mountAllRoutes } from "./routes/index.js";
 *   mountAllRoutes(app, deps);
 *
 * Surface area is deliberately scoped to CORE + SUPPORTING per docs/ROUTE_AUDIT.md.
 * Most DEFER/DELETE-tier modules stay off this router (see routes/.wire-check-ignore).
 * Edge cache, mobile, and voice stacks remain mounted — CI and mobile/voice clients depend on them.
 */

// CORE
import { mountCsrfRoutes } from "./csrf.js";
import mountAuthRoutes from "./auth.js";
import mountChatRoutes from "./chat.js";
import mountHealthRoutes from "./health.js";
import mountKnowledgeRoutes from "./knowledge.js";
import { mountDatasetRoutes } from "./datasets.js";
import { mountSearchRoutes } from "./search.js";
import { mountWorkflowRoutes } from "./workflows.js";
import mountWorkspacesRoutes from "./workspaces.js";
import { mountWorkspaceMigrationRoutes } from "./workspace-migration.js";
import { mountConversationRoutes } from "./conversations.js";
import { mountBillingRoutes } from "./billing.js";
import { mountPricingRoutes as mountPricingEngineRoutes } from "./pricing-engine.js";
import { mountMemoryRoutes } from "./memory.js";
import { mountAgentRunStreamRoutes } from "./agent-run-stream.js";
import { mountAgentHitlRoutes } from "./agent-hitl.js";
import { mountAgentArtifactRoutes } from "./agent-artifacts.js";
import { mountContextRoutes } from "./context.js";
import { mountMcpRoutes } from "./mcp.js";

// SUPPORTING
import mountTasksRoutes from "./tasks.js";
import mountIntegrationsRoutes from "./integrations.js";
import { mountSlackDiscordRoutes } from "./slack-discord.js";
import mountRecipesRoutes from "./recipes.js";
import { mountExecuteRoutes } from "./execute.js";
import { mountWebhookRoutes } from "./webhooks.js";
import mountTeamsRoutes from "./teams.js";
import { mountRbacRoutes } from "./rbac.js";
import mountAdminRoutes from "./admin.js";
import mountAgentStatsAdminRoutes from "./admin-agent-stats.js";
import mountAdminQuotaRoutes from "./admin-quotas.js";
import mountAdminFeatureFlagRoutes from "./admin-feature-flags.js";
import mountAdminPromptPatchesRoutes from "./admin-prompt-patches.js";
import mountAdminEvalHistoryRoutes from "./admin-eval-history.js";
import mountAdminTracesRoutes from "./admin-traces.js";
import mountAdminTraceStreamRoutes from "./admin-trace-stream.js";
import mountTraceShareRoutes from "./trace-share.js";
import { mountEvalRoutes } from "./eval.js";
import { mountCollaborationRoutes } from "./collaboration.js";
import { mountPresenceRoutes } from "./presence.js";
import mountUsageRoutes from "./usage.js";
import { mountUsageDashboardRoutes } from "./usage-dashboard.js";
import { mountAuditReplayRoutes } from "./audit-replay.js";
import { mountAnalyticsRoutes } from "./analytics.js";
import { mountBackupRoutes } from "./backup.js";
import mountMultimodalRoutes from "./multimodal.js";
import { mountFeedbackRoutes } from "./feedback.js";
import { mountAgentFeedbackRoutes } from "./agent-feedback.js";
import { mountSecurityRoutes } from "./security.js";
import { mountSecurityScorecardRoutes } from "./security-scorecard.js";
import { mountModelQualityRoutes } from "./model-quality.js";
import { mountReplayRoutes } from "./replay.js";
import { mountTrajectoryBranchRoutes } from "./trajectory-branch.js";
import { mountAgentResumeRoutes } from "./agent-resume.js";
import { mountAgentSandboxRoutes } from "./agent-sandbox.js";
import { mountSignalsRoutes } from "./signals.js";
import { mountObservabilitySnapshotRoutes } from "./observability-snapshot.js";
import mountDocsRoutes from "./docs.js";
import { mountSecretsRoutes } from "./secrets.js";
import { mountPlaybookRoutes } from "./playbooks.js";
import { mountWikiRoutes } from "./wiki.js";
import { mountCodebaseSearchRoutes } from "./codebase-search.js";
import { mountGithubWorkflowRoutes } from "./github-workflow.js";
import mountPrReviewRoutes from "./pr-review-agent.js";
import mountRepoRagRoutes from "./repo-rag.js";
import mountTestGenRoutes from "./test-gen.js";
import mountEvalInProdRoutes from "./eval-in-prod.js";
import mountChaosEngineeringRoutes from "./chaos-engineering.js";
import mountSafetySlaRoutes from "./safety-sla.js";
import { mountRedTeamRoutes } from "./red-team-harness.js";
import { mountModelCardRoutes } from "./model-card-generator.js";
import { mountBiasEvalRoutes } from "./bias-eval-suite.js";
import { mountKTelemetryRoutes } from "./k-anonymous-telemetry.js";
import { mountJudgeCalibrationRoutes } from "./judge-calibration.js";
import { mountPreferenceRoutes } from "./preference-collection.js";
import { mountPreferenceDatasetRoutes } from "./preference-datasets.js";
import { mountBisectionRoutes } from "./regression-bisection.js";
import { mountSyntheticUsersRoutes } from "./synthetic-users.js";
import { mountSyntheticRoutes } from "./synthetic.js";
import { mountSyntheticTasksRoutes } from "./synthetic-tasks.js";
import { mountCrdtRoutes } from "./crdt.js";
import { mountBrandingRoutes } from "./branding.js";
import { mountModelRegistryRoutes } from "./model-registry.js";
import { mountModelApprovalRoutes } from "./model-approval.js";
import { mountCanaryRoutes } from "./canary.js";
import { mountErrorBudgetRoutes } from "./error-budget.js";
import { mountConstitutionalAiRoutes } from "./constitutional-ai.js";
import { mountGdprRoutes } from "./gdpr.js";
import { mountEntitlementReviewRoutes } from "./entitlement-reviews.js";
import { mountOfflineModelsRoutes } from "./offline-models.js";
import { mountAgentFuzzRoutes } from "./agent-fuzz.js";
import { mountTrajectoryAnomalyRoutes } from "./trajectory-anomaly.js";
import { mountPostMortemRoutes } from "./post-mortem.js";
import { mountProceduralMemoryRoutes } from "./procedural-memory.js";
import { mountAdviceRoutes } from "./advice.js";
import { mountGoogleConnectRoutes } from "./google-connect.js";
import { mountByokRoutes } from "./byok.js";
import { mountWorkspaceMcpRoutes } from "./workspace-mcp.js";
import { mountOpenApiToolRoutes } from "./openapi-tools.js";
import { mountPolicyBuilderRoutes } from "./policy-builder.js";
import { mountSetupWizardRoutes } from "./setup-wizard.js";
import { mountApprovalRoutes } from "./approvals.js";
import { mountEmbedWidgetRoutes } from "./embed-widget.js";
import { mountModelDeprecationRoutes } from "./model-deprecation.js";
import mountComplianceRoutes from "./compliance.js";
import mountLoadSheddingRoutes from "./load-shedding.js";
import { mountSessionInsightsRoutes } from "./session-insights.js";
import { mountReasoningMemoryRoutes } from "./reasoning-memory.js";
import { mountPluginRoutes } from "./plugins.js";
import mountTraceExplorerRoutes from "./traces.js";
import { mountAnnotationRoutes } from "./annotations.js";
import { mountHierarchyRoutes } from "./hierarchy.js";
import { mountExplainabilityRoutes } from "./explainability.js";
import { mountScheduledAgentRoutes } from "./scheduled-agents.js";
import { mountInitiativeRoutes } from "./initiative.js";
import { mountCostBudgetRoutes } from "./cost-budget.js";
import { mountMcpRegistryRoutes } from "./mcp-registry.js";
import { mountEntitlementsRoutes } from "./entitlements.js";
import { mountTrialRoutes } from "./trials.js";
import { mountAdminRevenueRoutes } from "./admin-revenue.js";
import mountPushNotificationRoutes from "./push-notifications.js";
import { mountCostEstimateRoutes } from "./cost-estimate.js";
import { mountEdgeCacheRoutes } from "./edge-cache.js";
import { mountMobileRoutes } from "./mobile.js";
import { mountVoiceRoutes } from "./voice.js";
import mountVoiceCloningRoutes from "./voice-cloning.js";

import { mountV2Routes } from "./v2/index.js";

const mountFunctions = [
  // CORE
  mountCsrfRoutes,
  mountAuthRoutes,
  mountWorkspaceMigrationRoutes,
  mountChatRoutes,
  mountHealthRoutes,
  mountKnowledgeRoutes,
  mountDatasetRoutes,
  mountSearchRoutes,
  mountWorkflowRoutes,
  mountWorkspacesRoutes,
  mountConversationRoutes,
  mountBillingRoutes,
  mountPricingEngineRoutes,
  mountMemoryRoutes,
  mountAgentRunStreamRoutes,
  mountAgentHitlRoutes,
  mountAgentArtifactRoutes,
  mountContextRoutes,
  mountMcpRoutes,

  // SUPPORTING — automation, integrations, multi-tenant
  mountTasksRoutes,
  mountIntegrationsRoutes,
  mountSlackDiscordRoutes,
  mountRecipesRoutes,
  mountExecuteRoutes,
  mountWebhookRoutes,
  mountTeamsRoutes,
  mountRbacRoutes,

  // SUPPORTING — admin & ops
  mountAdminRoutes,
  mountAgentStatsAdminRoutes,
  mountAdminQuotaRoutes,
  mountAdminFeatureFlagRoutes,
  mountAdminPromptPatchesRoutes,
  mountAdminEvalHistoryRoutes,
  mountAdminTracesRoutes,
  mountAdminTraceStreamRoutes,
  mountTraceShareRoutes,
  mountEvalRoutes,
  mountTraceExplorerRoutes,
  mountAnnotationRoutes,
  mountExplainabilityRoutes,

  // SUPPORTING — collaboration & multi-user
  mountCollaborationRoutes,
  mountPresenceRoutes,
  mountHierarchyRoutes,

  // SUPPORTING — observability for users
  mountUsageRoutes,
  mountUsageDashboardRoutes,
  mountAuditReplayRoutes,
  mountAnalyticsRoutes,
  mountBackupRoutes,
  mountMultimodalRoutes,
  mountFeedbackRoutes,
  mountAgentFeedbackRoutes,
  mountSecurityRoutes,
  mountSecurityScorecardRoutes,
  mountModelQualityRoutes,
  mountReplayRoutes,
  mountTrajectoryBranchRoutes,
  mountAgentResumeRoutes,
  mountAgentSandboxRoutes,
  mountSignalsRoutes,
  mountObservabilitySnapshotRoutes,
  mountDocsRoutes,
  mountCostEstimateRoutes,

  // SUPPORTING — code vertical & developer tools
  mountSecretsRoutes,
  mountPlaybookRoutes,
  mountWikiRoutes,
  mountCodebaseSearchRoutes,
  mountGithubWorkflowRoutes,
  mountPrReviewRoutes,
  mountRepoRagRoutes,
  mountTestGenRoutes,
  mountEvalInProdRoutes,
  mountChaosEngineeringRoutes,
  mountSafetySlaRoutes,
  mountRedTeamRoutes,
  mountModelCardRoutes,
  mountBiasEvalRoutes,
  mountKTelemetryRoutes,
  mountJudgeCalibrationRoutes,
  mountPreferenceRoutes,
  mountPreferenceDatasetRoutes,
  mountBisectionRoutes,
  mountSyntheticUsersRoutes,
  mountSyntheticRoutes,
  mountSyntheticTasksRoutes,
  mountCrdtRoutes,
  mountBrandingRoutes,
  mountModelRegistryRoutes,
  mountModelApprovalRoutes,
  mountCanaryRoutes,
  mountErrorBudgetRoutes,
  mountConstitutionalAiRoutes,
  mountGdprRoutes,
  mountEntitlementReviewRoutes,
  mountOfflineModelsRoutes,
  mountAgentFuzzRoutes,
  mountTrajectoryAnomalyRoutes,
  mountPostMortemRoutes,
  mountProceduralMemoryRoutes,
  mountAdviceRoutes,
  mountGoogleConnectRoutes,
  mountByokRoutes,
  mountWorkspaceMcpRoutes,
  mountOpenApiToolRoutes,
  mountPolicyBuilderRoutes,
  mountSetupWizardRoutes,
  mountApprovalRoutes,
  mountEmbedWidgetRoutes,
  mountModelDeprecationRoutes,
  mountComplianceRoutes,
  mountLoadSheddingRoutes,
  mountSessionInsightsRoutes,
  mountReasoningMemoryRoutes,
  mountPluginRoutes,
  mountScheduledAgentRoutes,
  mountInitiativeRoutes,
  mountCostBudgetRoutes,
  mountMcpRegistryRoutes,
  mountEntitlementsRoutes,
  mountTrialRoutes,
  mountAdminRevenueRoutes,
  mountPushNotificationRoutes,

  // SUPPORTING — edge CDN, mobile API, voice (mounted for regression tests & clients)
  mountEdgeCacheRoutes,
  mountMobileRoutes,
  mountVoiceRoutes,
  mountVoiceCloningRoutes,
];

/**
 * Mount all extracted route modules on the Express app.
 * @param {import("express").Express} app
 * @param {object} deps - Shared middleware, helpers, config, and lib imports
 */
export function mountAllRoutes(app, deps) {
  for (const mount of mountFunctions) {
    mount(app, deps);
  }
  // Mount v2 API routes
  mountV2Routes(app, deps);
}
