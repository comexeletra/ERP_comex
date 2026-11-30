"use client";

import { buildE2eFlow, DEFAULT_E2E_FLOW_CONFIG, type E2ePhase } from "../lib/e2e-flow";
import { ONBOARDING_STAGES, type OnboardingStage } from "../lib/onboarding";
import { useI18n } from "./I18nProvider";
import { Tooltip } from "./Tooltip";

/**
 * The stages of the guide as the End to End model defines them, in its default scenario (Não MTS, by sea). The
 * guide names T4 just "Transporte": the screens of chapter 3 follow sea and air alike.
 */
export function useOnboardingStages() {
  const { m } = useI18n();
  const model = buildE2eFlow(DEFAULT_E2E_FLOW_CONFIG, { mts: false, air: false }, m);
  const phase = (stage: OnboardingStage): E2ePhase => model.phases[ONBOARDING_STAGES.indexOf(stage)];
  const name = (stage: OnboardingStage) => stage === "T4" ? m.onboarding.process.transport : phase(stage).name;
  return { phase, name, label: (stage: OnboardingStage) => `${stage} · ${name(stage)}` };
}

/**
 * Stages a screen follows, in the side lists of the guide: a visible label and the codes, each naming its stage on
 * hover. A screen that supports every stage says so in words instead of a chip.
 */
export default function OnboardingStageChips({ stages }: { stages: readonly OnboardingStage[] }) {
  const { m } = useI18n();
  const t = m.onboarding.screens;
  const { label, name } = useOnboardingStages();
  if (stages.length === 0) return <span className="onboarding-option-every">{t.everyStage}</span>;
  return <span className="onboarding-option-facts">
    <span className="onboarding-option-label">{t.stages}</span>
    <span className="onboarding-stage-chips">
      {stages.map(stage => <Tooltip key={stage} content={label(stage)}>
        <span className="badge badge-info badge-sm">{stage}<span className="sr-only"> · {name(stage)}</span></span>
      </Tooltip>)}
    </span>
  </span>;
}
