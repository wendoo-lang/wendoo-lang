/** The part of a game's configuration that every game showing the world shares: its background, and how it draws. */
export const worldLook = {
  backgroundColor: "#2d3561",
  // For the generated textures, which are drawn several times smaller than they are.
  render: { mipmapFilter: "LINEAR_MIPMAP_LINEAR" },
} satisfies Phaser.Types.Core.GameConfig;
