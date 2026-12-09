import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { supabase } from "../lib/supabase";

const DeviceContext = createContext(null);
const STORAGE_KEY = "wattwise.device";

export function DeviceProvider({ children }) {
  const [devices, setDevices] = useState(null);
  const [selectedId, setSelectedId] = useState(() =>
    localStorage.getItem(STORAGE_KEY),
  );
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    const { data, error } = await supabase
      .from("devices")
      .select("id, name, user_id, last_seen")
      .order("created_at");
    if (error) setError(error.message);
    else {
      setDevices(data);
      setError("");
    }
  }, []);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 15_000);
    return () => clearInterval(timer);
  }, [reload]);

  const device =
    devices?.find((d) => d.id === selectedId) ?? devices?.[0] ?? null;

  const selectDevice = (id) => {
    localStorage.setItem(STORAGE_KEY, id);
    setSelectedId(id);
  };

  return (
    <DeviceContext.Provider
      value={{ devices, device, selectDevice, reload, error }}
    >
      {children}
    </DeviceContext.Provider>
  );
}

export function useDevices() {
  return useContext(DeviceContext);
}
