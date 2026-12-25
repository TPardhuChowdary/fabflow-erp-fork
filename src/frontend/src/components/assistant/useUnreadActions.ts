import { useAuth } from "@/AuthContext";
import { countUnreadActions } from "@/lib/assistantApi";
import { canView } from "@/permissions";
import { useEffect, useState } from "react";

/** How many inbox items this person has not opened yet. */
export function useUnreadActions(): number {
  const { currentUser } = useAuth();
  const [count, setCount] = useState(0);
  const id =
    currentUser && canView(currentUser, "email") ? currentUser.id : null;

  useEffect(() => {
    if (!id) return setCount(0);
    const load = () => void countUnreadActions(id).then(setCount);
    load();
    const timer = setInterval(load, 2 * 60 * 1000);
    window.addEventListener("assistant-read", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("assistant-read", load);
    };
  }, [id]);

  return count;
}
