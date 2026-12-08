import { useMutation, useQueryClient } from "@tanstack/react-query"

import { ApiError, api } from "@/lib/api"
import useCustomToast from "./useCustomToast"

type Action = { path: string; note?: string; done: string }

// One POST to /api/admin/..., then refresh every list and count, since an action moves items between them.
export function useAdminAction({ toastErrors = true } = {}) {
  const queryClient = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()
  return useMutation({
    mutationFn: ({ path, note = "" }: Action) => api(path, { note }),
    onSuccess: (_data, { done }) => showSuccessToast(done),
    onError: (e) => {
      if (toastErrors && !(e instanceof ApiError && e.status === 401)) showErrorToast(e.message)
    },
    onSettled: () => queryClient.invalidateQueries(),
  })
}
