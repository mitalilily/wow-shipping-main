import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
export function useDemoSetting<T extends Record<string, any>>(
  section: string,
  defaults: T,
) {
  const qc = useQueryClient();
  const [value, setValue] = useState<T>(() => ({
    ...defaults,
    ...(qc.getQueryData<any>(["demo-workspace"])?.settings?.[section] || {}),
  }));
  const [notice, setNotice] = useState(""),
    [pending, setPending] = useState(false);
  const save = async (next: T = value) => {
    setPending(true);
    setNotice("");
    try {
      await api.post("/demo/workspace/actions", {
        kind: "settings.save",
        data: { section, values: next },
      });
      setValue(next);
      await qc.invalidateQueries({ queryKey: ["demo-workspace"] });
      setNotice("Saved in your demo workspace.");
      return true;
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : "Unable to save sample settings.",
      );
      return false;
    } finally {
      setPending(false);
    }
  };
  return { value, setValue, notice, setNotice, pending, save };
}
