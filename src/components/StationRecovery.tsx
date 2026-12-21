import { createLibrary, defineComponent, Renderer, useTriggerAction } from '@openuidev/react-lang';
import { useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod/v4';

const langCode = z.enum(['te', 'en']);

const RetryAction = defineComponent({
  name: 'RetryAction',
  description: 'Button that tries the failed part again, once per press',
  props: z.object({ label: z.string(), busy: z.boolean() }),
  component: function RetryAction({ props }) {
    const trigger = useTriggerAction();
    // aria-disabled, not disabled: the button keeps keyboard focus while it is trying.
    return (
      <button
        type="button"
        className="recovery__retry"
        aria-disabled={props.busy}
        onClick={() => {
          if (!props.busy) void trigger(props.label, undefined, { type: 'retry' });
        }}
      >
        {props.label}
      </button>
    );
  },
});

const StationOption = defineComponent({
  name: 'StationOption',
  description: 'Button that tunes to another station, named in both display languages',
  props: z.object({
    id: z.string(),
    icon: z.string(),
    name: z.string(),
    nameLang: langCode,
    otherName: z.string(),
    otherLang: langCode,
    detail: z.string(),
  }),
  component: function StationOption({ props }) {
    const trigger = useTriggerAction();
    return (
      <button
        type="button"
        className="recovery__option"
        data-recovery-station={props.id}
        onClick={() =>
          void trigger(props.name, undefined, { type: 'tune', params: { id: props.id } })
        }
      >
        <span aria-hidden="true">{props.icon}</span>
        <span>
          <b lang={props.nameLang}>{props.name}</b>
          <span lang={props.otherLang}>{props.otherName}</span>
          <small>{props.detail}</small>
        </span>
      </button>
    );
  },
});

const ChannelOption = defineComponent({
  name: 'ChannelOption',
  description: 'Link to a YouTube channel, opened in a new tab',
  props: z.object({ name: z.string(), url: z.string() }),
  component: ({ props }) => (
    <a className="recovery__option" href={props.url} target="_blank" rel="noopener">
      <span aria-hidden="true">▶</span>
      <b>{props.name}</b>
    </a>
  ),
});

const RecoveryPanel = defineComponent({
  name: 'RecoveryPanel',
  description: 'Says what is unavailable, offers a retry and lists real alternatives',
  props: z.object({
    title: z.string(),
    body: z.string(),
    retry: RetryAction.ref,
    note: z.string(),
    optionsTitle: z.string(),
    options: z.array(z.union([StationOption.ref, ChannelOption.ref])),
  }),
  component: ({ props, renderNode }) => (
    <>
      <h2>{props.title}</h2>
      <p>{props.body}</p>
      <div className="recovery__try">
        {renderNode(props.retry)}
        {props.note ? <span>{props.note}</span> : null}
      </div>
      {props.options.length ? (
        <>
          <h3>{props.optionsTitle}</h3>
          <div className="recovery__options">{renderNode(props.options)}</div>
        </>
      ) : null}
    </>
  ),
});

export const recoveryLibrary = createLibrary({
  root: 'RecoveryPanel',
  components: [RecoveryPanel, RetryAction, StationOption, ChannelOption],
});

interface Props {
  /** OpenUI Lang from recoveryProgram(). */
  program: string;
  /** The only stations an action may tune to. */
  stationIds: readonly string[];
  onRetry: () => void;
  onTune: (id: string) => void;
  /** Plain version, shown if the program ever fails to render. */
  fallback: { title: string; retry: string };
}

export function StationRecovery(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [broken, setBroken] = useState(false);

  // Recovered while focus was in here: keep the keyboard at the screen, not the top of the page.
  useLayoutEffect(() => {
    const el = ref.current;
    const screen = el?.closest<HTMLElement>('.screen');
    return () => {
      if (el?.contains(document.activeElement))
        queueMicrotask(() => screen?.focus({ preventScroll: true }));
    };
  }, []);

  return (
    <div ref={ref} className="recovery" data-testid="station-recovery">
      {broken ? (
        <>
          <h2>{p.fallback.title}</h2>
          <button type="button" className="recovery__retry" onClick={p.onRetry}>
            {p.fallback.retry}
          </button>
        </>
      ) : (
        <Renderer
          response={p.program}
          library={recoveryLibrary}
          onError={(errors) => setBroken(errors.length > 0)}
          onAction={(e) => {
            if (e.type === 'retry') p.onRetry();
            else if (e.type === 'tune') {
              const id = e.params.id;
              if (typeof id === 'string' && p.stationIds.includes(id)) p.onTune(id);
            }
          }}
        />
      )}
    </div>
  );
}
