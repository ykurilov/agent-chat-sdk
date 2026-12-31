import type { AgentVideoView, GeneratedImagesView, MediaViewerItem, MediaViewerProps } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { Button, Icon, IconButton, ReplyPictures, Viewer } from "@ykurilov/rassvet";
import { useLayoutEffect, useRef, useState } from "react";

/** «16:9» → 1.78; непонятное — квадрат. */
function ratioOf(aspectRatio: string): number {
  const [width, height] = aspectRatio.split(":").map(Number);
  return width && height && width > 0 && height > 0 ? width / height : 1;
}

/** Картинки агента: деталь `ReplyPictures` пакета рисует место, рисование, готовую, подпись, сбой и остановку. */
export function RassvetGeneratedImages({ ordered, aspectRatio, items, places, stopped, wide }: GeneratedImagesView) {
  const labels = useChatLabels();
  const ratio = ratioOf(aspectRatio);
  const pictureName = labels.composerSettings.image;
  const interrupted = { name: pictureName, ratio, undone: { how: "stopped" as const } };
  const pictures = (places ?? items).map((item) => {
    const retry = "onRetry" in item && item.onRetry && { onRetry: item.onRetry };
    if (item.state === "stopped") return { name: pictureName, ratio, undone: { how: "stopped" as const, ...retry } };
    if (item.state === "failed") return { name: pictureName, ratio, undone: { how: "failed" as const, ...(item.reason && { why: item.reason }), ...retry } };
    // Рядом с остановленной может заново рисоваться другая: `places` различает их сам.
    if (item.state === "loading") return stopped && !places ? interrupted : { name: labels.images.loading, ratio };
    return {
      name: `${labels.images.open}: ${item.alt}`,
      src: item.src,
      ratio: item.width && item.height ? item.width / item.height : ratio,
      onPress: (pressed: HTMLElement) => item.onOpen(pressed),
      ...(item.caption && { caption: item.caption }),
    };
  });
  // Без `places` SDK после «Стоп» не присылает то, что не успело нарисоваться: на эти места тоже нужно слово об остановке.
  const unsent = stopped && !places ? Math.max(ordered - items.length, 0) : 0;
  return (
    <div data-generated-images="">
      <ReplyPictures {...(wide && { wide })} pictures={[...pictures, ...Array.from({ length: unsent }, () => interrupted)]} />
    </div>
  );
}

/** Видео агента: плеер грузится только по нажатию. Временно до п.54. */
export function RassvetAgentVideo({ title, embedUrl, poster, duration, start }: AgentVideoView) {
  const labels = useChatLabels();
  const [playing, setPlaying] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const details = [duration, start && labels.videos.from(start)].filter(Boolean).join(" · ");
  return (
    <figure className="rassvet-video">
      <div ref={frameRef} data-video-frame="" className="rassvet-frame">
        {playing ? (
          <iframe src={embedUrl} title={title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        ) : (
          <button type="button" aria-label={`${labels.videos.play}: ${title}`} onClick={() => setPlaying(true)}>
            {poster ? <img src={poster} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="film" />}
          </button>
        )}
      </div>
      <figcaption className="rassvet-row">
        <span className="rassvet-loud">{title}</span>
        {details && <span className="rassvet-hint">{details}</span>}
        {playing && document.fullscreenEnabled && <Button look="quiet" icon="enlarge" name={labels.videos.fullscreen} onPress={() => void frameRef.current?.requestFullscreen()} />}
      </figcaption>
    </figure>
  );
}

/** Просмотр: картинки — деталь `Viewer` пакета. Есть схемы — простое окно, временно до п.32: деталь не знает SVG. */
export function RassvetMediaViewer(props: MediaViewerProps) {
  const { items, index, onIndexChange, onClose } = props;
  const open = items[index];
  if (!open) return null;
  if (items.some((item) => item.kind === "diagram")) return <PlainViewer {...props} />;
  const pictures = items.flatMap((item) =>
    item.kind === "image" ? [{ id: item.key, alt: item.alt, src: item.src, ratio: item.width && item.height ? item.width / item.height : 1 }] : [],
  );
  return (
    <Viewer
      name={nameOf(open)}
      items={pictures}
      open={open.key}
      onTurn={(key) => onIndexChange(items.findIndex((item) => item.key === key))}
      onClose={onClose}
    />
  );
}

const nameOf = (item: MediaViewerItem) => (item.kind === "image" ? item.alt : "");

function PlainViewer({ items, index, onIndexChange, onClose }: MediaViewerProps) {
  const labels = useChatLabels();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const item = items[index]!;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const turn = (next: number) => {
    if (items[next]) onIndexChange(next);
  };
  return (
    <dialog
      ref={dialogRef}
      aria-label={nameOf(item) || labels.voice.diagramOnScreen}
      className="rassvet-viewer"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // Esc закрывает только окно: панель агента под ним остаётся.
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
        if (event.key === "ArrowLeft") turn(index - 1);
        if (event.key === "ArrowRight") turn(index + 1);
      }}
    >
      <div className="rassvet-row">
        <IconButton name={labels.viewer.close} icon="close" onPress={onClose} />
        {items.length > 1 && (
          <>
            <IconButton name={labels.viewer.previous} icon="left" disabled={index === 0} onPress={() => turn(index - 1)} />
            <span aria-live="polite">{labels.viewer.counter(index + 1, items.length)}</span>
            <IconButton name={labels.viewer.next} icon="right" disabled={index === items.length - 1} onPress={() => turn(index + 1)} />
          </>
        )}
      </div>
      {item.kind === "image" ? (
        <img src={item.src} alt={item.alt} />
      ) : (
        <>
          <div aria-hidden="true" className="rassvet-svg" dangerouslySetInnerHTML={{ __html: item.svg }} />
          <p className="rassvet-aloud">{item.source}</p>
        </>
      )}
    </dialog>
  );
}
