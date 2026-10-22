import { createContext, useEffect } from "react";
import { useUser, useAuth as useClerkAuth } from "@clerk/clerk-react";
import { apiRequest, queryClient } from "@/lib/queryClient";

export type AppUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
};

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  syncUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  syncUser: async () => {},
});

function clerkToAppUser(clerkUser: ReturnType<typeof useUser>["user"]): AppUser | null {
  if (!clerkUser) return null;
  const email =
    clerkUser.primaryEmailAddress?.emailAddress ??
    clerkUser.emailAddresses[0]?.emailAddress ??
    null;
  const composedName =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
    clerkUser.username ||
    (email ? email.split("@")[0] : null);
  const displayName = clerkUser.fullName ?? composedName;
  return {
    uid: clerkUser.id,
    email,
    displayName,
    photoURL: clerkUser.imageUrl ?? null,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useClerkAuth();
  const { user: clerkUser } = useUser();
  const user = isSignedIn ? clerkToAppUser(clerkUser) : null;
  const loading = !isLoaded;

  // Sign-in side effect: hit /api/auth/sync so the server upserts the internal
  // users row (linking to a legacy Firebase account by email if one exists).
  // Sign-out side effect: clear the query cache so the next user doesn't see
  // stale data.
  useEffect(() => {
    if (!isLoaded) return;
    if (isSignedIn) {
      apiRequest("POST", "/api/auth/sync").catch((err) => {
        console.error("Failed to sync user:", err);
      });
    } else {
      queryClient.clear();
    }
  }, [isLoaded, isSignedIn]);

  const syncUser = async () => {
    if (!isSignedIn) return;
    await apiRequest("POST", "/api/auth/sync");
  };

  return (
    <AuthContext.Provider value={{ user, loading, syncUser }}>
      {children}
    </AuthContext.Provider>
  );
}
