"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { withToast } from "@/components/form-feedback";
import { type FieldDef, FormField } from "@/components/fields";
import type { FormState } from "@/lib/form";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

function EntityForm({
  fields,
  values,
  hidden,
  action,
  onDone,
  submitLabel,
}: {
  fields: FieldDef[];
  values?: Record<string, string>;
  hidden?: Record<string, string>;
  action: Action;
  onDone: () => void;
  submitLabel: string;
}) {
  const [wrapped] = useState(() => withToast(action, onDone));
  const [state, formAction, pending] = useActionState<FormState, FormData>(wrapped, {});

  return (
    <form action={formAction} className="space-y-4">
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => (
          <FormField key={f.name} field={f} state={state} defaultValue={values?.[f.name]} />
        ))}
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Menyimpan…" : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Dialog tambah/ubah data generik untuk halaman master data. */
export function EntityDialog({
  title,
  description,
  trigger,
  triggerVariant = "default",
  fields,
  values,
  hidden,
  action,
  submitLabel = "Simpan",
  wide,
}: {
  title: string;
  description?: string;
  trigger: string;
  triggerVariant?: "default" | "ghost" | "outline" | "destructive";
  fields: FieldDef[];
  values?: Record<string, string>;
  hidden?: Record<string, string>;
  action: Action;
  submitLabel?: string;
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size={triggerVariant === "ghost" ? "sm" : "default"}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className={wide ? "sm:max-w-2xl" : undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {open && (
          <div className="max-h-[70dvh] overflow-y-auto px-1">
            <EntityForm
              fields={fields}
              values={values}
              hidden={hidden}
              action={action}
              onDone={() => setOpen(false)}
              submitLabel={submitLabel}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
