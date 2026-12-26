/* The owner's artwork, written by scripts/make-assets.mjs. Raise the version when a file changes. */
export const ASSETS = {
  /** Square mark for the header, .webp under /images. */
  mark: "/images/srone-mark.webp?v=1" as string,
  /** The light mark without a ground, for the large drawing on the home page. */
  light: "/images/srone-mark-light.webp?v=1" as string,
  /** Shown in /token.json as the picture of the token. */
  icon: "/icon-512.png?v=2" as string,
} as const;
