import type { GameState } from '../../../shared/types';
import sceneTavern from '../assets/scene-tavern.webp';
// To use the sign-in tavern instead, import '../assets/tavern.webp' here and point SCENE_IMAGE at it.

/** The one picture behind the story page. */
const SCENE_IMAGE: string = sceneTavern;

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
