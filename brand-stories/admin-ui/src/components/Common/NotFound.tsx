import { Link } from "@tanstack/react-router"

import { buttonVariants } from "@/components/ui/button"

const NotFound = () => (
  <div className="flex min-h-[60svh] flex-col items-center justify-center gap-4 p-4 text-center" data-testid="not-found">
    <title>Not found · Moderation desk</title>
    <p className="font-serif text-6xl">404</p>
    <p className="text-muted-foreground">This page of the moderation desk doesn't exist.</p>
    <Link to="/" className={buttonVariants()}>
      Back to the overview
    </Link>
  </div>
)

export default NotFound
