import { useEffect, useRef } from "react";

/** Plays one track. A single element is not sure to play a voice and shared sound together. */
export default function TrackAudio({ track }: { track: MediaStreamTrack }) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.srcObject = new MediaStream([track]);
    audio.volume = 1;
    audio.muted = false;
    const play = () => audio.play().catch(() => {});
    audio.oncanplay = play;
    play();
    return () => {
      audio.oncanplay = null;
      audio.srcObject = null;
    };
  }, [track]);

  return <audio ref={audioRef} autoPlay controls={false} />;
}
