// The repository's package manager and Git hooks apply only to contributors.
export const hooks = {
  beforePacking(manifest) {
    const published = { ...manifest };
    delete published.scripts;
    delete published.devDependencies;
    delete published.packageManager;

    return published;
  },
};
