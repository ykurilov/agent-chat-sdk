import { Button } from "@ykurilov/rassvet";
import type { ReactNode } from "react";

/** Строка, которая раскрывается по нажатию: тихая кнопка пакета и содержимое под ней. Временно до п.44, 45, 47. */
export function Disclosure({ name, open, onOpenChange, children }: { name: string; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return (
    <>
      <Button look="quiet" name={name} icon={open ? "down" : "right"} open={open} onPress={() => onOpenChange(!open)} />
      {open && <div className="rassvet-details">{children}</div>}
    </>
  );
}
