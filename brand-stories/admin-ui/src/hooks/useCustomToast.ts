import { toast } from "@/components/ui/toaster"

const useCustomToast = () => ({
  showSuccessToast: (description: string) => toast("success", "Done", description),
  showErrorToast: (description: string) => toast("error", "That didn't work", description),
})

export default useCustomToast
