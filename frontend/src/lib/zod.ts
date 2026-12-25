import { z } from 'zod'

// zod writes faster checks with `new Function`, which the content policy (nginx.conf.template)
// refuses. Set before any schema is made, so it never tries. Import z from here, not from 'zod'
// (.oxlintrc.json holds to that).
z.config({ jitless: true })

export { z }
