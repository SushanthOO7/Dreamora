import { WorkspaceShell } from "../../components/workspace-shell";
import { InstalledModels } from "../../components/installed-models";
export default function ModelsPage() {
  return (
    <WorkspaceShell
      title="Models"
      description="See what ComfyUI has installed and which models your generation workflows can use."
    >
      <InstalledModels />
    </WorkspaceShell>
  );
}
