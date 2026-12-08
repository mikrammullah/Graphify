interface AuthLayoutProps {
  children: React.ReactNode
}

export function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between bg-primary p-12 text-primary-foreground lg:flex">
        <a href="/" className="font-serif text-2xl">
          Moderation desk
        </a>
        <p className="max-w-sm font-serif text-3xl leading-snug italic">
          Every story here was shared in trust. Publish only what its author agreed to.
        </p>
      </div>
      <main className="flex flex-col gap-4 p-6 md:p-10">
        <a href="/" className="font-serif text-xl lg:hidden">
          Moderation desk
        </a>
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-xs">{children}</div>
        </div>
      </main>
    </div>
  )
}
