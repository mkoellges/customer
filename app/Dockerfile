# Node 26 to match the machine the tests run on. Testing on one major and
# shipping another invites bugs that only appear in the container.
#
# Nothing environment specific belongs in this image. STAGE, the PG* settings and
# PORT all arrive at runtime, so one build serves staging and production and the
# two are told apart by their image tag alone.
FROM node:26-alpine

WORKDIR /app

# Dependencies first, so a code change does not invalidate the npm layer.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Passed by build-image.sh. Left unset by a plain docker build, and then the
# About window says unbekannt rather than showing a blank line.
#
# Declared here, after the dependency layer, on purpose: these change on every
# build, and in front of `RUN npm ci` they would invalidate that cache each time.
ARG GIT_COMMIT=""
ARG BUILD_DATE=""
ENV GIT_COMMIT=$GIT_COMMIT
ENV BUILD_DATE=$BUILD_DATE

# The node user cannot bind port 80, which is why the app listens on 8080.
USER node
EXPOSE 8080
CMD ["node", "server.js"]
