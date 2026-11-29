import { useMemo } from 'react';
import type { GameState } from '../../../shared/types';

/** The newest finished scene picture in the story, or null while there is none. */
export function newestScenePicture(state: GameState): string | null {
  for (let i = state.log.length - 1; i >= 0; i--) {
    const id = state.log[i].scene?.imageId;
    if (id) return id;
  }
  return null;
}

/**
 * The room behind the story page: the newest scene picture, blurred and dimmed, under a vignette and one
 * warm light. Without a picture yet it is only the dark and the light. It never asks for a new picture.
 */
export function SceneBackdrop({ state }: { state: GameState }) {
  const id = useMemo(() => newestScenePicture(state), [state.log]); // eslint-disable-line react-hooks/exhaustive-deps -- the log is what changes
  return (
    <div className="scene-backdrop" aria-hidden="true">
      {id && <div key={id} className="sb-picture" style={{ backgroundImage: `url(/pictures/${id})` }} />}
      <div className="sb-light" />
    </div>
  );
}
