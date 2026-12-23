// WebBrowser delivers the OAuth result to the screen that started sign-in.
// Letting Router also handle that URL pushes Account Settings over setup.
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  if (
    /^fullfrillsbalance:\/\/cloud-account\/?[?#]/i.test(path) &&
    /[?#&](code|error|error_description)=/.test(path)
  ) {
    return null;
  }
  return path;
}
