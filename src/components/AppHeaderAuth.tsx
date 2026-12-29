import { t } from '../lib/i18n';
import { SignedIn, SignedOut, SignInButton, UserButton } from '@clerk/clerk-react';

/**
 * 同期は任意。サインインしなくてもタスクはこの端末に保存される。
 */
export function AppHeaderAuth() {
  return (
    <>
      <SignedIn>
        <UserButton afterSignOutUrl="/" />
      </SignedIn>
      <SignedOut>
        <SignInButton mode="modal">
          <button
            type="button"
            className="ghost-btn app-header-sign-in"
            title={t("サインインすると、この端末のタスクを他の端末とも同期できます（任意）", 'Sign in to sync tasks across devices (optional)')}
          >
            sync
          </button>
        </SignInButton>
      </SignedOut>
    </>
  );
}
