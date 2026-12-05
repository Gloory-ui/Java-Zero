package ru.javazero.learning;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class LearningApplication {
    private static final String SERVICE = env("SERVICE_NAME", "learning-service");
    private static final String USERS_URL = env("USERS_URL", "http://localhost:8081");
    private static final String NOTIFICATIONS_URL = env(
        "NOTIFICATIONS_URL", "http://localhost:8082");
    private static final String REDIS_HOST = env("REDIS_HOST", "localhost");
    private static final int REDIS_PORT = Integer.parseInt(env("REDIS_PORT", "6379"));
    private static final Pattern ID_PATH = Pattern.compile("^/tasks/(\\d+)$");
    private static final Set<String> STATUSES = Set.of("NEW", "IN_PROGRESS", "COMPLETED");
    private static final HttpClient HTTP = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(3))
        .build();

    private LearningApplication() {}

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(env("PORT", "8080"));
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/", LearningApplication::handle);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
        log("started on port " + port);
    }

    private static void handle(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        String path = exchange.getRequestURI().getPath();
        log(method + " " + path);
        try {
            if ("OPTIONS".equals(method)) {
                send(exchange, 204, "");
                return;
            }
            if ("GET".equals(method) && "/health".equals(path)) {
                send(exchange, 200, "{\"status\":\"ok\",\"service\":\"" + SERVICE + "\"}");
                return;
            }
            if ("GET".equals(method) && "/ready".equals(path)) {
                readiness(exchange);
                return;
            }
            if ("GET".equals(method) && "/tasks".equals(path)) {
                listTasks(exchange);
                return;
            }
            if ("POST".equals(method) && "/tasks".equals(path)) {
                createTask(exchange);
                return;
            }

            Matcher idMatcher = ID_PATH.matcher(path);
            if (idMatcher.matches()) {
                long id = Long.parseLong(idMatcher.group(1));
                switch (method) {
                    case "GET" -> getTask(exchange, id);
                    case "PUT" -> updateTask(exchange, id);
                    case "DELETE" -> deleteTask(exchange, id);
                    default -> sendError(exchange, 405, "method not allowed");
                }
                return;
            }
            sendError(exchange, 404, "route not found");
        } catch (IllegalArgumentException ex) {
            sendError(exchange, 400, ex.getMessage());
        } catch (SQLException ex) {
            log("database error: " + ex.getMessage());
            sendError(exchange, 500, "database operation failed");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            sendError(exchange, 503, "inter-service request interrupted");
        } catch (Exception ex) {
            log("unexpected error: " + ex.getMessage());
            sendError(exchange, 500, "internal server error");
        }
    }

    private static void readiness(HttpExchange exchange) throws SQLException, IOException {
        try (Connection connection = openConnection();
             Statement statement = connection.createStatement();
             ResultSet ignored = statement.executeQuery("SELECT 1")) {
            send(exchange, 200, "{\"status\":\"ok\",\"service\":\"" + SERVICE + "\"}");
        }
    }

    private static void listTasks(HttpExchange exchange) throws SQLException, IOException {
        String sql = "SELECT id, user_id, title, status, created_at, updated_at " +
            "FROM learning_tasks ORDER BY id";
        List<String> tasks = new ArrayList<>();
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql);
             ResultSet result = statement.executeQuery()) {
            while (result.next()) {
                tasks.add(toJson(result));
            }
        }
        send(exchange, 200, "[" + String.join(",", tasks) + "]");
    }

    private static void getTask(HttpExchange exchange, long id) throws SQLException, IOException {
        String cached = cacheGet(id);
        if (cached != null) {
            log("cache hit for task id=" + id);
            send(exchange, 200, cached);
            return;
        }
        String sql = "SELECT id, user_id, title, status, created_at, updated_at " +
            "FROM learning_tasks WHERE id = ?";
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setLong(1, id);
            try (ResultSet result = statement.executeQuery()) {
                if (!result.next()) {
                    sendError(exchange, 404, "task not found");
                    return;
                }
                String json = toJson(result);
                cacheSet(id, json);
                log("cache miss for task id=" + id + "; value stored in Redis");
                send(exchange, 200, json);
            }
        }
    }

    private static void createTask(HttpExchange exchange)
        throws SQLException, IOException, InterruptedException {
        String body = readBody(exchange);
        long userId = requiredLong(body, "userId");
        String title = requiredString(body, "title");

        if (!userExists(userId)) {
            sendError(exchange, 400, "userId does not reference an existing user");
            return;
        }

        String sql = "INSERT INTO learning_tasks(user_id, title) VALUES (?, ?) " +
            "RETURNING id, user_id, title, status, created_at, updated_at";
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setLong(1, userId);
            statement.setString(2, title);
            try (ResultSet result = statement.executeQuery()) {
                result.next();
                String json = toJson(result);
                long taskId = result.getLong("id");
                cacheSet(taskId, json);
                log("created task id=" + taskId + " for userId=" + userId);
                send(exchange, 201, json);
            }
        }
    }

    private static void updateTask(HttpExchange exchange, long id)
        throws SQLException, IOException, InterruptedException {
        String body = readBody(exchange);
        String title = requiredString(body, "title");
        String status = requiredString(body, "status").toUpperCase();
        if (!STATUSES.contains(status)) {
            throw new IllegalArgumentException("status must be NEW, IN_PROGRESS or COMPLETED");
        }

        String sql = "UPDATE learning_tasks SET title = ?, status = ?, updated_at = NOW() " +
            "WHERE id = ? RETURNING id, user_id, title, status, created_at, updated_at";
        long userId;
        String json;
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setString(1, title);
            statement.setString(2, status);
            statement.setLong(3, id);
            try (ResultSet result = statement.executeQuery()) {
                if (!result.next()) {
                    sendError(exchange, 404, "task not found");
                    return;
                }
                userId = result.getLong("user_id");
                json = toJson(result);
            }
        }

        if ("COMPLETED".equals(status)) {
            notifyTaskCompleted(userId, id, title);
        }
        cacheSet(id, json);
        log("updated task id=" + id + " status=" + status);
        send(exchange, 200, json);
    }

    private static void deleteTask(HttpExchange exchange, long id) throws SQLException, IOException {
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(
                 "DELETE FROM learning_tasks WHERE id = ?")) {
            statement.setLong(1, id);
            if (statement.executeUpdate() == 0) {
                sendError(exchange, 404, "task not found");
                return;
            }
        }
        cacheDelete(id);
        log("deleted task id=" + id);
        send(exchange, 204, "");
    }

    private static boolean userExists(long userId) throws IOException, InterruptedException {
        HttpRequest request = HttpRequest.newBuilder()
            .uri(URI.create(USERS_URL + "/users/" + userId))
            .timeout(Duration.ofSeconds(5))
            .GET()
            .build();
        HttpResponse<String> response = HTTP.send(request, HttpResponse.BodyHandlers.ofString());
        log("users-service validation returned status=" + response.statusCode());
        return response.statusCode() == 200;
    }

    private static void notifyTaskCompleted(long userId, long taskId, String title)
        throws IOException, InterruptedException {
        String body = "{\"userId\":" + userId + ",\"message\":\"" +
            escape("Task #" + taskId + " completed: " + title) + "\"}";
        HttpRequest request = HttpRequest.newBuilder()
            .uri(URI.create(NOTIFICATIONS_URL + "/notifications"))
            .timeout(Duration.ofSeconds(5))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(body))
            .build();
        HttpResponse<String> response = HTTP.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 201) {
            throw new IOException("notifications-service returned " + response.statusCode());
        }
        log("notifications-service accepted completion event for task id=" + taskId);
    }

    private static String cacheGet(long taskId) {
        try {
            return redisCommand("GET", "task:" + taskId);
        } catch (IOException ex) {
            log("Redis GET unavailable, falling back to PostgreSQL: " + ex.getMessage());
            return null;
        }
    }

    private static void cacheSet(long taskId, String json) {
        try {
            redisCommand("SETEX", "task:" + taskId, "120", json);
        } catch (IOException ex) {
            log("Redis SETEX unavailable; request continues without cache: " + ex.getMessage());
        }
    }

    private static void cacheDelete(long taskId) {
        try {
            redisCommand("DEL", "task:" + taskId);
        } catch (IOException ex) {
            log("Redis DEL unavailable; request continues: " + ex.getMessage());
        }
    }

    private static String redisCommand(String... arguments) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(REDIS_HOST, REDIS_PORT), 1500);
            socket.setSoTimeout(1500);
            OutputStream output = socket.getOutputStream();
            output.write(("*" + arguments.length + "\r\n").getBytes(StandardCharsets.UTF_8));
            for (String argument : arguments) {
                byte[] bytes = argument.getBytes(StandardCharsets.UTF_8);
                output.write(("$" + bytes.length + "\r\n").getBytes(StandardCharsets.UTF_8));
                output.write(bytes);
                output.write("\r\n".getBytes(StandardCharsets.UTF_8));
            }
            output.flush();

            BufferedInputStream input = new BufferedInputStream(socket.getInputStream());
            int responseType = input.read();
            if (responseType == -1) {
                throw new IOException("empty Redis response");
            }
            String header = readRedisLine(input);
            if (responseType == '-') {
                throw new IOException("Redis error: " + header);
            }
            if (responseType == '$') {
                int length = Integer.parseInt(header);
                if (length == -1) {
                    return null;
                }
                byte[] payload = input.readNBytes(length);
                if (payload.length != length) {
                    throw new IOException("truncated Redis response");
                }
                input.readNBytes(2);
                return new String(payload, StandardCharsets.UTF_8);
            }
            return header;
        }
    }

    private static String readRedisLine(BufferedInputStream input) throws IOException {
        StringBuilder line = new StringBuilder();
        int previous = -1;
        int current;
        while ((current = input.read()) != -1) {
            if (previous == '\r' && current == '\n') {
                line.setLength(line.length() - 1);
                return line.toString();
            }
            line.append((char) current);
            previous = current;
        }
        throw new IOException("unterminated Redis response");
    }

    private static String toJson(ResultSet result) throws SQLException {
        OffsetDateTime createdAt = result.getObject("created_at", OffsetDateTime.class);
        OffsetDateTime updatedAt = result.getObject("updated_at", OffsetDateTime.class);
        return "{\"id\":" + result.getLong("id") +
            ",\"userId\":" + result.getLong("user_id") +
            ",\"title\":\"" + escape(result.getString("title")) + "\"" +
            ",\"status\":\"" + escape(result.getString("status")) + "\"" +
            ",\"createdAt\":\"" + createdAt + "\"" +
            ",\"updatedAt\":\"" + updatedAt + "\"}";
    }

    private static Connection openConnection() throws SQLException {
        String host = env("DB_HOST", "localhost");
        String port = env("DB_PORT", "5432");
        String database = env("DB_NAME", "java_zero_coursework");
        String url = "jdbc:postgresql://" + host + ":" + port + "/" + database;
        return DriverManager.getConnection(url, env("DB_USER", "java_zero"),
            env("DB_PASSWORD", "java_zero_local_password"));
    }

    private static String readBody(HttpExchange exchange) throws IOException {
        return new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
    }

    private static String requiredString(String json, String field) {
        Pattern pattern = Pattern.compile("\\\"" + Pattern.quote(field) +
            "\\\"\\s*:\\s*\\\"((?:\\\\.|[^\\\"])*)\\\"");
        Matcher matcher = pattern.matcher(json);
        if (!matcher.find() || matcher.group(1).isBlank()) {
            throw new IllegalArgumentException(field + " is required");
        }
        return matcher.group(1)
            .replace("\\\"", "\"")
            .replace("\\n", "\n")
            .replace("\\\\", "\\");
    }

    private static long requiredLong(String json, String field) {
        Pattern pattern = Pattern.compile("\\\"" + Pattern.quote(field) + "\\\"\\s*:\\s*(\\d+)");
        Matcher matcher = pattern.matcher(json);
        if (!matcher.find()) {
            throw new IllegalArgumentException(field + " is required and must be a positive number");
        }
        return Long.parseLong(matcher.group(1));
    }

    private static String escape(String value) {
        return value.replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "\\r");
    }

    private static void sendError(HttpExchange exchange, int status, String message) throws IOException {
        send(exchange, status, "{\"error\":\"" + escape(message) + "\"}");
    }

    private static void send(HttpExchange exchange, int status, String body) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
        exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        if (status == 204) {
            exchange.sendResponseHeaders(status, -1);
        } else {
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
        }
        exchange.close();
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static void log(String message) {
        System.out.println("[" + SERVICE + "] " + message);
    }
}
