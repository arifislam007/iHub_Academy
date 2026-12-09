FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# pdftoppm turns an uploaded slides PDF into slide images
RUN apk add --no-cache poppler-utils

# Install exactly the locked production dependencies
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY backend/*.js ./
# LMS course content (quiz banks), built by scripts/build-course-json.py
COPY backend/content ./content
# Trainer uploads (slides, handouts) live on the lms_uploads volume mounted here
RUN mkdir -p /app/uploads && chown node:node /app/uploads

# Run as the unprivileged user that ships with the node image
USER node

EXPOSE 3000

CMD ["node", "server.js"]
