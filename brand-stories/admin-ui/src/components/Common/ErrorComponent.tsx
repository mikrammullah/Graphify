import type { ErrorComponentProps } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"

const ErrorComponent = ({ error, reset }: ErrorComponentProps) => (
  <div className="flex min-h-[60svh] flex-col items-center justify-center gap-4 p-4 text-center" data-testid="error-component">
    <p className="font-serif text-4xl">Something went wrong</p>
    <p className="max-w-md text-muted-foreground">{error instanceof Error && error.message ? error.message : "Please try again."}</p>
    <Button onClick={reset}>Try again</Button>
  </div>
)

export default ErrorComponent
