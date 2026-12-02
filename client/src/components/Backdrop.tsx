import type { GameState } from '../../../shared/types';
import tavern from '../assets/tavern.webp'; // the sign-in tavern; swap this import for another picture

/** The one picture behind the story page. */
const SCENE_IMAGE: string = tavern;

/**
 * The room behind the story page: one fixed tavern painting, blurred and dimmed, under a vignette and one
 * warm light. It does not change with the story.
 */
export function SceneBackdrop(_props: { state: GameState }) {
  return (
    <div className="scene-backdrop" aria-hidden="true">
      <div className="sb-picture" style={{ backgroundImage: `url(${SCENE_IMAGE})` }} />
      <div className="sb-light" />
    </div>
  );
}
