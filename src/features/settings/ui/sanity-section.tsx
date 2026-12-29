"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveSanitySettings } from "../actions";
import type { FormState } from "../schema";
import { FieldError, FormMessage } from "./form-bits";

/** Sanity project of this workspace's website. The write token is entered below as an encrypted secret. */
export function SanitySection({
  initial,
}: {
  initial: { projectId: string; dataset: string; apiVersion: string; postPath: string; categoryId: string; gradient: string };
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSanitySettings, {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="sanity-project" className="mb-1.5">
            Project ID
          </Label>
          <Input id="sanity-project" name="projectId" defaultValue={initial.projectId} placeholder="abc123xy" aria-invalid={Boolean(e.projectId)} />
          <FieldError message={e.projectId} />
        </div>
        <div>
          <Label htmlFor="sanity-dataset" className="mb-1.5">
            Dataset
          </Label>
          <Input id="sanity-dataset" name="dataset" defaultValue={initial.dataset} placeholder="production" aria-invalid={Boolean(e.dataset)} />
          <FieldError message={e.dataset} />
        </div>
        <div>
          <Label htmlFor="sanity-api" className="mb-1.5">
            API version
          </Label>
          <Input id="sanity-api" name="apiVersion" defaultValue={initial.apiVersion} placeholder="2026-01-01" aria-invalid={Boolean(e.apiVersion)} />
          <FieldError message={e.apiVersion} />
        </div>
        <div>
          <Label htmlFor="sanity-path" className="mb-1.5">
            Đường dẫn bài trên website
          </Label>
          <Input id="sanity-path" name="postPath" defaultValue={initial.postPath} placeholder="/blog/{slug}" aria-invalid={Boolean(e.postPath)} />
          <FieldError message={e.postPath} />
        </div>
        <div>
          <Label htmlFor="sanity-category" className="mb-1.5">
            Category mặc định (_id)
          </Label>
          <Input id="sanity-category" name="categoryId" defaultValue={initial.categoryId} placeholder="category-cam-nang" aria-invalid={Boolean(e.categoryId)} />
          <FieldError message={e.categoryId} />
        </div>
        <div>
          <Label htmlFor="sanity-gradient" className="mb-1.5">
            Gradient thẻ bài (khi tạo mới)
          </Label>
          <Input id="sanity-gradient" name="gradient" defaultValue={initial.gradient} placeholder="from-emerald-700 to-teal-500" aria-invalid={Boolean(e.gradient)} />
          <FieldError message={e.gradient} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu cài đặt Sanity"}
        </Button>

        <FormMessage state={state} />
      </div>
    </form>
  );
}
