import { useEffect } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { PIPELINE_STEPS, TECH_STACK_LAYERS } from '../utils/techStack';

interface TechStackModalProps {
  onClose: () => void;
}

export function TechStackModal({ onClose }: TechStackModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="lv-over" role="dialog" aria-modal="true" aria-labelledby="tech-stack-title">
      <div className="lv-animate-in relative w-full max-w-4xl rounded-3xl bg-[#1a100d] p-5 shadow-[0_0_0_1px_rgba(255,236,214,0.14),0_28px_80px_-24px_rgba(0,0,0,0.92)] sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="tech-stack-title"
              className="font-display text-2xl font-semibold text-[#fff6ea] sm:text-3xl"
            >
              Tech Stack &amp; Architecture
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-[#fff6ea]/75">
              Everything runs locally inside the browser using typed pure logic, offscreen canvas pixel sampling, and unified mobile/desktop pointer events.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tech stack"
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#fff6ea]/75 transition-colors hover:bg-white/10 hover:text-[#fff6ea]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Data-flow pipeline */}
        <div className="mt-4 rounded-2xl bg-[#120b09]/70 px-4 py-3">
          <p className="text-xs font-semibold text-[#f3c07f]">Processing pipeline</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-[#fff6ea]/85 sm:text-sm">
            {PIPELINE_STEPS.map((step, i) => (
              <span key={step} className="inline-flex items-center gap-2">
                <span className="font-medium">{step}</span>
                {i < PIPELINE_STEPS.length - 1 && (
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#f3c07f]/70" aria-hidden="true" />
                )}
              </span>
            ))}
          </div>
        </div>

        {/* Stack layers */}
        <div className="mt-5 grid max-h-[62dvh] gap-5 overflow-y-auto pr-1 lg:max-h-none lg:grid-cols-3 lg:overflow-visible">
          {TECH_STACK_LAYERS.map((layer) => (
            <section key={layer.name} className="border-t border-[#ffecd6]/10 pt-3.5 first:border-t-0 first:pt-0 lg:border-t-0 lg:pt-0">
              <h3 className="font-display text-base font-semibold text-[#f3c07f]">
                {layer.name}
              </h3>
              <dl className="mt-2.5 space-y-2.5">
                {layer.items.map((item) => (
                  <div key={item.title} className="rounded-xl bg-[#241610]/65 p-3">
                    <dt className="font-display text-sm font-semibold text-[#fff6ea]">
                      {item.title}
                    </dt>
                    <dd className="mt-0.5 text-xs leading-relaxed text-[#fff6ea]/72">
                      {item.role}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <div className="mt-5 flex justify-end border-t border-[#ffecd6]/10 pt-4">
          <button type="button" className="lv-btn" onClick={onClose}>
            Back to photo
          </button>
        </div>
      </div>
    </div>
  );
}
