import { useLanguage } from "@/app/i18n";
import { Canvas } from "@/shell/Canvas";
import { PanelOf } from "@/shell/Panels";
import { QuestionDialog } from "@/shell/Question";

export default function App() {
  useLanguage();
  return (
    <>
      <div className="work">
        <Canvas />
        <PanelOf kind="side" />
      </div>
      <PanelOf kind="dialog" />
      <QuestionDialog />
    </>
  );
}
