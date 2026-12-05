package ru.javazero.notifications;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class NotificationsApplication {
    private static final String SERVICE = env("SERVICE_NAME", "notifications-service");
    private static final Pattern ID_PATH = Pattern.compile("^/notifications/(\\d+)$");

    private NotificationsApplication() {}

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(env("PORT", "8080"));
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/", NotificationsApplication::handle);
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
            if ("GET".equals(method) && "/notifications".equals(path)) {
                listNotifications(exchange);
                return;
            }
            if ("POST".equals(method) && "/notifications".equals(path)) {
                createNotification(exchange);
                return;
            }
            Matcher idMatcher = ID_PATH.matcher(path);
            if (idMatcher.matches() && "DELETE".equals(method)) {
                deleteNotification(exchange, Long.parseLong(idMatcher.group(1)));
                return;
            }
            sendError(exchange, 404, "route not found");
        } catch (IllegalArgumentException ex) {
            sendError(exchange, 400, ex.getMessage());
        } catch (SQLException ex) {
            log("database error: " + ex.getMessage());
            if ("23503".equals(ex.getSQLState())) {
                sendError(exchange, 400, "userId does not reference an existing user");
            } else {
                sendError(exchange, 500, "database operation failed");
            }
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

    private static void listNotifications(HttpExchange exchange) throws SQLException, IOException {
        String sql = "SELECT id, user_id, message, created_at FROM notifications ORDER BY id";
        List<String> notifications = new ArrayList<>();
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql);
             ResultSet result = statement.executeQuery()) {
            while (result.next()) {
                notifications.add(toJson(result));
            }
        }
        send(exchange, 200, "[" + String.join(",", notifications) + "]");
    }

    private static void createNotification(HttpExchange exchange) throws SQLException, IOException {
        String body = readBody(exchange);
        long userId = requiredLong(body, "userId");
        String message = requiredString(body, "message");

        String sql = "INSERT INTO notifications(user_id, message) VALUES (?, ?) " +
            "RETURNING id, user_id, message, created_at";
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setLong(1, userId);
            statement.setString(2, message);
            try (ResultSet result = statement.executeQuery()) {
                result.next();
                String json = toJson(result);
                log("notification created for userId=" + userId + ": " + message);
                send(exchange, 201, json);
            }
        }
    }

    private static void deleteNotification(HttpExchange exchange, long id)
        throws SQLException, IOException {
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(
                 "DELETE FROM notifications WHERE id = ?")) {
            statement.setLong(1, id);
            if (statement.executeUpdate() == 0) {
                sendError(exchange, 404, "notification not found");
                return;
            }
        }
        log("deleted notification id=" + id);
        send(exchange, 204, "");
    }

    private static String toJson(ResultSet result) throws SQLException {
        OffsetDateTime createdAt = result.getObject("created_at", OffsetDateTime.class);
        return "{\"id\":" + result.getLong("id") +
            ",\"userId\":" + result.getLong("user_id") +
            ",\"message\":\"" + escape(result.getString("message")) + "\"" +
            ",\"createdAt\":\"" + createdAt + "\"}";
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
        exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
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
