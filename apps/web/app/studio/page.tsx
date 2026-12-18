import { WorkspaceShell } from "../../components/workspace-shell";
import { StudioWorkbench } from "../../components/studio-workbench";
import { getProjects, getPrompts, getProviders } from "../../lib/api";

export default async function StudioPage() {
  const [providers, prompts, projects] = await Promise.all([
    getProviders(),
    getPrompts(),
    getProjects()
  ]);

  return (
    <WorkspaceShell
      title="Generation Studio"
      description="Turn an idea into an image or video. Choose an installed model and make it yours."
    >
      <StudioWorkbench
        providers={providers}
        promptPresets={prompts}
        projects={projects}
      />
    </WorkspaceShell>
  );
}
